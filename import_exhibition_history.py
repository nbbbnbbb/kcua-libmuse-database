#!/usr/bin/env python3
"""Build the exhibition join from saved official HTML and a published catalog snapshot.
Requires lxml. See README for file naming. Never imports images or review data.
"""
from collections import defaultdict
from datetime import date
from pathlib import Path
import argparse, json, re, unicodedata
from lxml import html

YEAR = re.compile(r'(?<!\d)(1[5-9]\d{2}|20\d{2})(?!\d)')
DATE = re.compile(r'(20\d{2}|19\d{2})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})')
THEMES = re.compile(r'日本画|東洋美術|中国絵画|中国美術|南画|仏画|仏教図像|模写|模本|絵手本|粉本|動物画|屏風|絵巻|景聴園|日本の絵画')
GENERIC_AUTHORS = {"", "不詳", "作者不詳", "作者未詳", "不明", "無款", "無名"}
ACCESSION = re.compile(r'(?<!\d)\d{10,14}(?!\d)')

def normalized(s):
    return unicodedata.normalize("NFKC", s or "").casefold()

def key(s):
    s = normalized(s).strip().strip('《》「」『』')
    return re.sub(r'\s+', '', s).replace('廣','広').replace('號','号').replace('圖','図').replace('髙','高')

def clean(el):
    return ' '.join(' '.join(el.itertext()).split())

def cells(tr, carry, *, labels=False):
    cols = []
    col = 0
    remaining = {}
    def inherited():
        nonlocal col
        while col in carry:
            text, repeats = carry[col]
            cols.append(text)
            if repeats > 1: remaining[col] = (text, repeats - 1)
            col += 1
    for cell in tr.xpath('./td|./th'):
        inherited()
        text = clean(cell)
        try:
            span = min(20, max(1,int(cell.get('colspan','1'))))
            down = min(400, max(1,int(cell.get('rowspan','1'))))
        except ValueError:
            span = down = 1
        for j in range(span):
            val = text if j == 0 or (labels and key(text) == "制作時期") or cell.tag == 'th' else ''
            cols.append(val)
            if down > 1: remaining[col] = (val,down-1)
            col += 1
    inherited()
    return cols, remaining

def rows(doc):
    date_headers = {'年','制作年','時代','西暦','年代','制作年代','制作時期'}
    for t in doc.xpath('//table'):
        carry, header = {}, None
        trs=t.xpath('./tr|./thead/tr|./tbody/tr')
        if trs and 'table-02' in (t.get('class') or '').split():
            first=trs[0].xpath('./td')
            if 8 <= len(first) <= 11 and clean(first[1]) and re.match(r'^(?:\d+|[一二三四五六七八九十])',clean(first[6])):
                header=(1,0,[7,8],[],False)
        for tr in trs:
            labels, _ = cells(tr, carry, labels=True)
            line, carry = cells(tr, carry)
            ks = list(map(key,labels))
            ti = next((i for i,c in enumerate(ks) if c in ('名称','作品名','題名','資料名','作品名称','資料名称')),None)
            ai = next((i for i,c in enumerate(ks) if c in ('作者','作家','作者名','制作者','筆者','作家名','制作','作者等')),None)
            if ti is not None and (ai is not None or any(c in ('制作年','制作時期','形態','技法','資料番号') for c in ks)):
                header = (ti,ai,[i for i,c in enumerate(ks) if c in date_headers],[i for i,c in enumerate(ks) if c in ('資料番号','収蔵番号','登録番号')], '制作時期' in ks)
                continue
            if header is None or len(line) < 2: continue
            ti,ai,yi,ii,source_period = header
            if ti >= len(line) or not line[ti] or key(line[ti]) in {'計','合計','小計'}: continue
            dat = list(dict.fromkeys(line[i] for i in yi if i<len(line) and line[i]))
            year = next((d for d in dat if YEAR.search(d)), dat[0] if dat else "")
            ids = [m.group() for i in ii if i<len(line) for m in ACCESSION.finditer(line[i])]
            row = {'title':line[ti], 'artist':line[ai] if ai is not None and ai<len(line) else '', 'year':year}
            if source_period and dat:
                row['source_dates'] = dat
                # Keep both official cells in the derived record. Prefer a valid western
                # label, then an era label; don't display a spreadsheet artifact as a year.
                if len(source_spans(dat)) > 1:
                    row['year'] = '／'.join(dat)
                else:
                    row['year'] = next((d for d in dat if western_span(d)),
                                       next((d for d in dat if era_span(d)), dat[0]))
            yield row,ids

def catalog_index(source):
    byid, bypair = {}, defaultdict(list)
    for p in sorted(source.glob('*.json')):
        group = re.fullmatch(r'(catalog|quarantine)-(\d+)\.json',p.name)
        if not group: continue
        for w in json.loads(p.read_text()):
            ident = str(w['id'])
            if ident in byid: continue
            record = (w,group[1]=='quarantine')
            byid[ident] = record
            bypair[(key(w.get('artist')),key(w.get('title')))].append(record)
    if not byid:
        raise ValueError('No catalog parts supplied')
    return byid,bypair

ERAS = {
    '明治': (1868, 1912), '大正': (1912, 1926), '昭和': (1926, 1989),
    '平成': (1989, 2019), '令和': (2019, None),
}

def western_span(raw):
    text = normalized(raw).strip()
    match = re.fullmatch(r'(?:c\.\s*)?(1[5-9]\d{2}|20\d{2})(?:\s*[-–〜~]\s*(\d{2}|\d{4}))?年?(?:頃)?', text)
    if not match: return None
    lower = int(match[1])
    upper = int(match[2]) if match[2] else lower
    if match[2] and len(match[2]) == 2:
        upper += (lower//100)*100
    return (lower, upper) if upper >= lower else None

def era_span(raw):
    text = normalized(raw).strip()
    match = re.fullmatch(r'(明治|大正|昭和|平成|令和)\s*(元|[1-9]\d?)年?(?:\s*[-–〜~]\s*(元|[1-9]\d?)年?)?(?:頃)?', text)
    if not match: return None
    first, last = ERAS[match[1]]
    lower = first + (1 if match[2]=='元' else int(match[2])) - 1
    end = match[3] or match[2]
    upper = first + (1 if end=='元' else int(end)) - 1
    return (lower, upper) if lower <= upper and (last is None or upper <= last) else None

def source_spans(labels):
    return {span for label in labels if (span := western_span(label) or era_span(label))}

def associate(row, ids, byid, bypair):
    k=(key(row['artist']),key(row['title']))
    direct=list({i for i in ids if i in byid})
    if len(direct)==1:
        return byid[direct[0]]
    if ids or k[0] in GENERIC_AUTHORS:
        return None
    candidates=bypair.get(k,[])
    text=normalized(row['year'])
    y=YEAR.search(text)
    if 'source_dates' in row:
        spans = source_spans(row['source_dates'])
        if len(spans) > 1:
            return None  # Neither value is sufficient to resolve a conflicting row.
        if spans:
            lower, upper = next(iter(spans))
            candidates = [r for r in candidates if r[0].get('first_year') is not None
                          and r[0]['first_year'] <= upper
                          and (r[0].get('last_year') or r[0]['first_year']) >= lower]
    elif y:
        lower=upper=int(y[1])
        edge=re.fullmatch(r'(?:c\.\s*)?(\d{4})\s*[-–〜~]\s*(\d{2}|\d{4})',text)
        if edge:
            upper=int(edge[2])
            if len(edge[2])==2: upper+=(lower//100)*100
        candidates=[r for r in candidates if r[0].get('first_year') is not None and r[0]['first_year']<=upper and (r[0].get('last_year') or r[0]['first_year'])>=lower]
    return candidates[0] if len(candidates)==1 else None

def highlights(doc):
    """Parse standalone, explicitly listed artist/title lines; never parse narrative."""
    for tr in doc.xpath('//article//tr'):
        cs=tr.xpath('./th|./td')
        if len(cs)!=2 or clean(cs[0]) not in ('主な展示作品','主な出品作品','主な展示資料','主な展示予定作品'):
            continue
        cell=cs[1]
        copy=html.fromstring(html.tostring(cell,encoding='unicode'))
        for br in copy.xpath('.//br'):
            br.tail='\n'+(br.tail or '')
        for block in copy.xpath('.//p|.//li'):
            block.tail='\n'+(block.tail or '')
        for line in copy.text_content().splitlines():
            line=' '.join(line.split()).strip()
            detail=re.fullmatch(r'([^《》「」]{0,36})《([^《》]{1,150})》([^《》「」]{0,100})',line)
            if not detail: continue
            author,title,year=(x.strip() for x in detail.groups())
            if re.search(r'[。，、：:]',author): continue
            y=YEAR.search(year)
            yield {'title':title,'artist':author,'year':y[1] if y else ''},[]

def build(source):
    byid,bypair=catalog_index(source)
    archive = list(source.glob('ev-*.html'))
    missing, events = [], []
    for p in sorted(archive):
        event_id = p.stem.partition('-')[2]
        if not event_id.isdigit(): continue
        path=f'/muse/exhibition/{event_id}/'
        doc=html.parse(str(p))
        title=doc.xpath('normalize-space(//h2[1])')
        dates=next((clean(r[1]) for tr in doc.xpath('//tr') if len(r:=tr.xpath('./th|./td'))>=2 and clean(r[0])=='展示期間'),'')
        first=DATE.search(normalized(dates))
        if not title or not first:
            missing.append([event_id,title,'no date or title'])
            continue
        result=[]
        checklist=list(rows(doc))
        legacy_path=None
        if not checklist:
            code=re.search(r'コード[：:\s]+(E\d{3})',doc.getroot().text_content())
            if code and (old:=source/f'legacy-{code[1]}.html').is_file():
                archived=html.parse(str(old))
                if code[1] in archived.getroot().text_content():
                    checklist=list(rows(archived))
                    if checklist: legacy_path=f'/muse/data/{code[1]}.html'
        partial=not checklist
        for row,ids in checklist or list(highlights(doc)):
            rec=associate(row,ids,byid,bypair)
            if rec:
                w,isolated=rec
                row['id']=str(w['id'])
                if isolated: row['quarantine']=True
            result.append(row)
        if not result:
            missing.append([event_id,title,'no structured checklist'])
            continue
        if not (THEMES.search(title) or any('id' in r for r in result)):
            continue
        y,m,d=map(int,first.groups())
        event=dict(fy=y-(m<4),date=date(y,m,d).isoformat(),title=title,dates=dates,path=path,works=result,partial=partial)
        if legacy_path: event['checklist']=legacy_path
        events.append(event)
    events.sort(key=lambda e:(e['date'],int(e['path'].split('/')[3])),reverse=True)
    return {'exhibitions':events},missing,len(archive)

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('source',type=Path)
    ap.add_argument('--out',type=Path, default=Path('web/exhibition-history.json'))
    args=ap.parse_args()
    data,missing,scanned=build(args.source)
    args.out.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    print(json.dumps(dict(scanned=scanned,exhibitions=len(data['exhibitions']),total=sum(len(e['works']) for e in data['exhibitions']),matched=sum('id' in w for e in data['exhibitions'] for w in e['works']),missing=missing),ensure_ascii=False))
