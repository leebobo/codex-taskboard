import { Bell, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { SearchResult } from "../api/types.js";
import { EMPTY_FILTERS, FilterBar, matchesTaskFilters, type BoardFilters } from "./FilterBar.js";

export function SearchView({ onSearch, onSelect }: { onSearch(query: string): Promise<SearchResult[]>; onSelect(result: SearchResult): void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [filters, setFilters] = useState<BoardFilters>(EMPTY_FILTERS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const value = query.trim();
    if (!value) { setResults([]); setLoading(false); setError(null); return; }
    let cancelled = false;
    setLoading(true);
    const handle = setTimeout(() => {
      void onSearch(value).then((items) => { if (!cancelled) { setResults(items); setError(null); } })
        .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason)); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 120);
    return () => { cancelled = true; clearTimeout(handle); };
  }, [query, onSearch]);

  const visibleResults = useMemo(() => results.filter((item) => matchesTaskFilters(item, filters)), [results, filters]);
  return <section className="view-panel search-view">
    <header><h1>全局搜索</h1><p>任务、评论、验收结果和显式会话摘要</p></header>
    <label className="search-input"><Search size={18} /><input type="search" aria-label="全局搜索" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索全部项目" /></label>
    {results.length > 0 && <div className="search-filters"><FilterBar value={filters} tasks={results} onChange={setFilters} /></div>}
    {loading && <p>正在搜索…</p>}
    {error && <p className="search-error" role="alert">搜索失败：{error}</p>}
    {!loading && query.trim() && results.length > 0 && <p className="search-count">显示 {visibleResults.length} / {results.length} 个结果</p>}
    <div className="search-results">{visibleResults.map((item) => <button key={item.taskId} onClick={() => onSelect(item)}>
      <strong>{item.projectName} / {item.title}</strong>
      <span>{item.taskKey} · {item.excerpt}</span>
      {item.unreadKinds.length > 0 && <span className="search-unread"><Bell size={12} />{item.unreadKinds.length} 条未读</span>}
    </button>)}</div>
  </section>;
}
