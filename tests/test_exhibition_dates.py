import unittest

from lxml import html

from import_exhibition_history import associate, key, rows, source_spans


class ExhibitionDatesTest(unittest.TestCase):
    def test_colspan_rowspan_keeps_both_source_labels_and_resolves_identity(self):
        doc = html.fromstring("""<table>
            <tr><th>作者</th><th>名称</th><th colspan=2>制作時期</th><th>備考</th></tr>
            <tr><td rowspan=2>作者A</td><td>写生帖</td><td>大正7年</td><td>1918</td><td>資料 2001</td></tr>
            <tr><td>写生帖</td><td>昭和10年</td><td>1935</td><td>2019年に修復</td></tr>
        </table>""")
        candidates = [({'first_year': y}, False) for y in (1918, 1935)]
        pairs = {(key('作者A'), key('写生帖')): candidates}
        for i, (row, ids) in enumerate(rows(doc)):
            self.assertEqual(int(row['year']), candidates[i][0]['first_year'])
            self.assertEqual(len(row['source_dates']), 2)
            self.assertEqual(associate(row, ids, {}, pairs), candidates[i])
            # Dates don't break a same-year tie.
            self.assertIsNone(associate(row, ids, {}, {next(iter(pairs)): [candidates[i]] * 2}))

    def test_broken_western_cell_is_preserved_but_not_parsed(self):
        doc = html.fromstring("""<table>
            <tr><td>作者</td><td>名称</td><td colspan=2>制作時期</td><td>備考</td></tr>
            <tr><td>作者A</td><td>図</td><td>大正4-7年</td><td>Aug-15</td><td>1998</td></tr>
        </table>""")
        row, _ = next(rows(doc))
        self.assertEqual(row['source_dates'], ['大正4-7年', 'Aug-15'])
        self.assertEqual(row['year'], '大正4-7年')
        self.assertEqual(source_spans(row['source_dates']), {(1915, 1918)})
        self.assertEqual(source_spans(['Mar-99', '2015年修復']), set())

    def test_no_inferred_identity_when_source_columns_conflict(self):
        row = {'title': '図', 'artist': '作者', 'year': '平成9年／1987', 'source_dates': ['平成9年', '1987']}
        candidates = {(key('作者'), key('図')): [({'first_year': 1987}, False)]}
        self.assertIsNone(associate(row, [], {}, candidates))

    def test_colspan_single_date_and_note(self):
        doc = html.fromstring("""<table><tr><th>作者</th><th>名称</th><th colspan=2>制作時期</th><th>備考</th></tr>
            <tr><td>作者A</td><td>図</td><td colspan=2>江戸時代</td><td>1998</td></tr></table>""")
        row, _ = next(rows(doc))
        self.assertEqual(row['source_dates'], ['江戸時代'])
        self.assertEqual(row['year'], '江戸時代')


if __name__ == '__main__':
    unittest.main()
