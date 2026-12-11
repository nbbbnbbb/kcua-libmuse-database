"use strict";

const chronologyTracks = {
  university: "大学・資料館",
  art: "美術・展覧会",
  society: "京都・社会",
};
const eraFormatter = new Intl.DateTimeFormat("ja-JP-u-ca-japanese", {era: "long", year: "numeric", timeZone: "UTC"});
const eraLabels = new Map();

function eraLabel(year) {
  if (!eraLabels.has(year)) {
    const date = new Date(0);
    date.setUTCFullYear(year, 0, 1);
    const first = eraFormatter.format(date);
    date.setUTCFullYear(year, 11, 31);
    const last = eraFormatter.format(date);
    eraLabels.set(year, first === last ? first : `${first}・${last}`);
  }
  return eraLabels.get(year);
}

const chronologySources = {
  museum: ["京都市立芸術大学芸術資料館「沿革」", "https://libmuse.kcua.ac.jp/muse/about/"],
  school: ["京都市立芸術大学「本学の概要」", "https://www.kcua.ac.jp/?page_id=6144"],
  meiji: ["芸術資料館「明治の図案科年表」", "https://libmuse.kcua.ac.jp/muse/data/E189CAP.html"],
  kaiga: ["芸術資料館「京都市立絵画専門学校時代」", "https://libmuse.kcua.ac.jp/muse/data/E267CAP.html"],
  transfer: ["京都市立芸術大学「大学移転」", "https://www.kcua.ac.jp/profile/iten/"],
  newCampus: ["京都市立芸術大学「キャンパスを創る」", "https://www.kcua.ac.jp/20231001_message_2/"],
  university: ["京都市立芸大芸術資源研究センター", "https://www.kcua.ac.jp/arc/11-7/"],
  tosa: ["芸術資料館「土佐派絵画資料展」", "https://libmuse.kcua.ac.jp/muse/exhibition/1099/"],
  kyoto: ["京都市「京都市のあゆみ」", "https://www.city.kyoto.lg.jp/sogo/page/0000015599.html"],
  exposition: ["国立国会図書館「博覧会一覧」", "https://www.ndl.go.jp/exposition/s1/index.html"],
  kyotoExpo: ["国立国会図書館「第4回内国勧業博覧会」", "https://www.ndl.go.jp/exposition/s1/naikoku4.html"],
  paris: ["国立国会図書館「1900年第5回パリ万博」", "https://www.ndl.go.jp/exposition/s1/1900.html"],
  sino: ["国立公文書館「日清戦争」", "https://www.archives.go.jp/exhibition/digital/modean_state/contents/nisshin-war/index.html"],
  bunten: ["文化庁「文部省美術展覧会（文展）関連」", "https://www.bunka.go.jp/tokei_hakusho_shuppan/hakusho_nenjihokokusho/archive/"],
  kokuga: ["京都国立近代美術館「国画創作協会回顧展」", "https://www.momak.go.jp/Japanese/exhibitionArchive/1993/246.html"],
  culture: ["文化庁「記念物100年」", "https://www.bunka.go.jp/tokei_hakusho_shuppan/shuppanbutsu/bunkazai_pamphlet/pdf/pamphlet_ja_10.pdf#page=18"],
  osaka: ["外務省『外交青書』日本万国博覧会", "https://www.mofa.go.jp/mofaj/gaiko/bluebook/1971/s46-2-7-3.htm"],
};

const chronologyEvents = [
  [1654, "art", "土佐光起が絵所預に復帰", "土佐光起が宮廷の絵所預職に就きます。", "tosa"],
  [1867, "art", "パリ万博に日本が正式参加", "江戸幕府などが出品しました。", "exposition"],
  [1868, "society", "明治への改元", "慶応4年から明治元年に改元されました。", "exposition"],
  [1877, "art", "第1回内国勧業博覧会", "東京・上野で開催され、美術品も展示されました。", "exposition"],
  [1880, "university", "京都府画学校が開設", "絵画教育に絵手本や粉本が用いられました。", "museum"],
  [1887, "university", "田能村直入が絵画などを寄贈", "教育資料としての収集が始まる契機になりました。", "museum"],
  [1889, "university", "市に移管、京都市画学校に", "京都府画学校の運営が京都市に移りました。", "school"],
  [1889, "society", "市制施行で京都市が成立", "市制により京都市が発足しました。", "kyoto"],
  [1891, "university", "京都市美術学校に改称", "絵画科と工芸図案科の修業年限が定められました。", "meiji"],
  [1894, "university", "卒業作品の収集が始まる", "図案科の卒業作品を購入し、以後の収蔵の起点になりました。", "museum"],
  [1894, "society", "日清戦争が始まる", "朝鮮をめぐる日本と清の軍事的対立が戦争に至りました。", "sino"],
  [1895, "art", "京都で第4回内国勧業博覧会", "岡崎で開催され、会場には美術館も設けられました。", "kyotoExpo"],
  [1900, "art", "第5回パリ万国博覧会", "19世紀末の美術・工芸・産業が紹介された国際博覧会です。", "paris"],
  [1907, "art", "第1回文展が開催", "文部省美術展覧会が始まりました。", "bunten"],
  [1909, "university", "京都市立絵画専門学校が創立", "後の美術専門学校につながる絵画専門教育の場が開かれました。", "kaiga"],
  [1911, "university", "絵画専門学校の第1回卒業式", "村上華岳、土田麦僊、小野竹喬らの世代が卒業しました。", "kaiga"],
  [1918, "university", "学内で参考品陳列会", "学校に収蔵されていた参考品が学内で展示されました。", "museum"],
  [1918, "art", "国画創作協会が結成", "京都の若手日本画家たちが、新作を発表する場を立ち上げました。", "kokuga"],
  [1923, "society", "関東大震災", "関東地方で震災が発生しました。", "culture"],
  [1933, "art", "京都美術館が開館", "現在の京都市京セラ美術館が開館しました。", "kyoto"],
  [1940, "university", "創立60周年の参考品陳列", "京都市美術館で学校の参考品が展示されました。", "museum"],
  [1945, "university", "京都市立美術専門学校に改称", "4月、絵画専門学校が美術専門学校となり、男女共学になりました。", "kaiga"],
  [1945, "society", "第二次世界大戦の終戦", "戦時から戦後への転換点です。", "culture"],
  [1950, "university", "京都市立美術大学が発足", "新制の美術大学へ移行しました。", "university"],
  [1950, "society", "文化財保護法が制定", "文化財保護を総合的に定める法律がつくられました。", "culture"],
  [1962, "university", "今熊野校舎に陳列館", "附属図書館の施設として陳列館が開設され、博物館業務が始まりました。", "museum"],
  [1969, "university", "京都市立芸術大学が発足", "美術大学と音楽短期大学が統合されました。", "school"],
  [1970, "society", "大阪万博が開催", "大阪の千里丘陵で日本万国博覧会が開催されました。", "osaka"],
  [1980, "university", "沓掛キャンパスへ移転", "美術と音楽の学部が一つのキャンパスにまとまりました。", "transfer"],
  [1991, "university", "芸術資料館を設置", "大学の附属施設として収集・展示の活動を継承しました。", "museum"],
  [1994, "society", "古都京都の文化財が世界遺産に登録", "京都・宇治・大津の文化財が世界文化遺産に登録されました。", "kyoto"],
  [2009, "university", "収蔵品検索を公開", "芸術資料館のウェブサイトで検索サービスが始まりました。", "museum"],
  [2023, "university", "崇仁の新キャンパスで活動開始", "10月、京都駅東部のキャンパスへ移転しました。", "newCampus"],
  [2024, "university", "芸術資料館の再開記念展", "新キャンパスでリニューアルオープン記念展が行われました。", "museum"],
].map(([year, track, title, description, source], index) => ({id: index + 1, year, track, title, description, source}));
