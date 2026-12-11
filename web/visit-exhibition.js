"use strict";

const wallNav = document.querySelector("#exhibit-walls");
const exhibitStatus = document.querySelector("#exhibit-status");
const exhibitRetry = document.querySelector("#exhibit-retry");

function exhibitElement(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function exhibitWorkRow(work) {
  const row = exhibitElement("li");
  const link = exhibitElement("a", work.title, "exhibit-work-title");
  link.href = "./visit.html#" + new URLSearchParams({work: work.id});
  const artist = exhibitElement("span", work.artist || "作者の記載なし");
  const metadata = exhibitElement("span", [work.year, work.form].filter(Boolean).join(" ／ "), "exhibit-work-meta");
  row.append(link, artist, metadata);
  return row;
}

function renderExhibit(works) {
  const byWall = new Map();
  const navigation = exhibitElement("ul");
  const sections = document.createDocumentFragment();
  for (const work of works) {
    if (!byWall.has(work.wall)) byWall.set(work.wall, new Map());
    // A multi-panel work may occupy multiple positions on the same wall.
    const wall = byWall.get(work.wall);
    if (!wall.has(work.id)) wall.set(work.id, work);
  }
  for (const [wall, items] of byWall) {
    const id = "wall-" + (navigation.children.length + 1);
    const navItem = exhibitElement("li");
    const link = exhibitElement("a", wall);
    link.href = "#" + id;
    navItem.append(link);
    navigation.append(navItem);

    const section = exhibitElement("section", "", "exhibit-wall");
    const heading = exhibitElement("h2", wall);
    heading.id = id;
    const list = exhibitElement("ul");
    for (const work of items.values()) list.append(exhibitWorkRow(work));
    section.append(heading, list);
    sections.append(section);
  }
  const count = new Set(works.map((work) => work.id)).size;
  exhibitStatus.textContent = `${count}点の出品資料を壁面・ケース別に掲載しています。`;
  wallNav.replaceChildren(navigation);
  wallNav.hidden = false;
  document.querySelector("#exhibit-works").replaceChildren(sections);
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

async function loadExhibit() {
  exhibitRetry.hidden = true;
  exhibitStatus.textContent = "出品一覧を読み込んでいます…";
  try {
    const response = await fetch("./exhibition-2026-keichouen-phase-1.json", {
      signal: AbortSignal.timeout?.(10000),
    });
    if (!response.ok) throw new Error("出品一覧に接続できません");
    const data = await response.json();
    renderExhibit(data.works);
  } catch {
    exhibitStatus.textContent = "出品一覧を読み込めませんでした。";
    exhibitRetry.hidden = false;
  }
}

exhibitRetry.addEventListener("click", loadExhibit);
loadExhibit();
