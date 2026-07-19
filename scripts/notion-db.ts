// 일회성: Notion DB → data_source 쿼리해서 행(페이지) 목록 출력 (2025-09-03 API).
// 사용: NOTION_TOKEN=... bun run scripts/notion-db.ts <databaseId>
const token = process.env.NOTION_TOKEN;
const dbId = process.argv[2];
const headers = {
  Authorization: `Bearer ${token}`,
  "Notion-Version": "2025-09-03",
  "Content-Type": "application/json",
};
function rich(arr: any[]): string {
  return (arr ?? []).map((t) => t.plain_text ?? "").join("");
}

// 1) DB에서 data source 목록 얻기
const dbRes = await fetch(`https://api.notion.com/v1/databases/${dbId}`, { headers });
if (!dbRes.ok) { console.error("DB:", await dbRes.text()); process.exit(1); }
const db = await dbRes.json();
const sources = db.data_sources ?? [];
console.error(`data_sources: ${JSON.stringify(sources)}`);

for (const src of sources) {
  const rows: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await fetch(`https://api.notion.com/v1/data_sources/${src.id}/query`, {
      method: "POST",
      headers,
      body: JSON.stringify(cursor ? { start_cursor: cursor, page_size: 100 } : { page_size: 100 }),
    });
    if (!res.ok) { console.error("query:", await res.text()); process.exit(1); }
    const data = await res.json();
    rows.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);

  for (const r of rows) {
    const titleProp = Object.values(r.properties ?? {}).find((p: any) => p.type === "title") as any;
    const title = titleProp ? rich(titleProp.title) : "(untitled)";
    console.log(`- ${title}\t(id=${r.id})`);
  }
  console.log(`\n총 ${rows.length}개 행 (source ${src.name ?? src.id})`);
}
