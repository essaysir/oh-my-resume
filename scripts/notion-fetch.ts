// 일회성: Notion 페이지 + 하위 블록을 재귀로 긁어 마크다운 비슷하게 출력.
// 사용: NOTION_TOKEN=... bun run scripts/notion-fetch.ts <pageId>
const token = process.env.NOTION_TOKEN;
const pageId = process.argv[2];
if (!token || !pageId) {
  console.error("need NOTION_TOKEN env and pageId arg");
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${token}`,
  "Notion-Version": "2022-06-28",
  "Content-Type": "application/json",
};

async function api(path: string) {
  const res = await fetch(`https://api.notion.com/v1/${path}`, { headers });
  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText} on ${path}: ${await res.text()}`);
  }
  return res.json();
}

function rich(arr: any[]): string {
  return (arr ?? []).map((t) => t.plain_text ?? "").join("");
}

async function blockChildren(id: string): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const q = cursor ? `?start_cursor=${cursor}&page_size=100` : `?page_size=100`;
    const data = await api(`blocks/${id}/children${q}`);
    out.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return out;
}

async function render(id: string, depth = 0): Promise<string[]> {
  const lines: string[] = [];
  const indent = "  ".repeat(depth);
  const blocks = await blockChildren(id);
  for (const b of blocks) {
    const t = b.type;
    const node = b[t];
    let text = "";
    switch (t) {
      case "heading_1": text = `\n# ${rich(node.rich_text)}`; break;
      case "heading_2": text = `\n## ${rich(node.rich_text)}`; break;
      case "heading_3": text = `\n### ${rich(node.rich_text)}`; break;
      case "paragraph": text = rich(node.rich_text); break;
      case "bulleted_list_item": text = `${indent}- ${rich(node.rich_text)}`; break;
      case "numbered_list_item": text = `${indent}1. ${rich(node.rich_text)}`; break;
      case "to_do": text = `${indent}- [${node.checked ? "x" : " "}] ${rich(node.rich_text)}`; break;
      case "toggle": text = `${indent}▸ ${rich(node.rich_text)}`; break;
      case "quote": text = `> ${rich(node.rich_text)}`; break;
      case "callout": text = `📌 ${rich(node.rich_text)}`; break;
      case "code": text = "```" + (node.language ?? "") + "\n" + rich(node.rich_text) + "\n```"; break;
      case "divider": text = "---"; break;
      case "child_page": text = `\n[CHILD PAGE] ${node.title} (id=${b.id})`; break;
      case "child_database": text = `\n[CHILD DB] ${node.title} (id=${b.id})`; break;
      case "table_row": text = `${indent}| ${(node.cells ?? []).map((c: any[]) => rich(c)).join(" | ")} |`; break;
      default: text = node?.rich_text ? rich(node.rich_text) : `[${t}]`;
    }
    if (text.trim() !== "" || t === "divider") lines.push(text);
    if (b.has_children && t !== "child_page" && t !== "child_database") {
      lines.push(...(await render(b.id, depth + 1)));
    }
    // child page는 재귀로 들어감 (이력서 내용이 하위 페이지에 있을 수 있음)
    if (t === "child_page" || t === "child_database") {
      lines.push(...(await render(b.id, depth + 1)));
    }
  }
  return lines;
}

const page = await api(`pages/${pageId}`);
const titleProp = Object.values(page.properties ?? {}).find((p: any) => p.type === "title") as any;
const title = titleProp ? rich(titleProp.title) : "(untitled)";
console.log(`# ${title}\n`);
const lines = await render(pageId);
console.log(lines.join("\n"));
