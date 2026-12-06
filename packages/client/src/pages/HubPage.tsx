import React, { useEffect, useRef, useState } from "react";
import { HUB_TAG_GROUPS, hubTagLabel, hubTopicForLabel, type CuratedSite, type HubCard } from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import {
  ChevronDownIcon,
  CloseIcon,
  CompassIcon,
  DownloadIcon,
  ExternalLinkIcon,
  GlobeIcon,
  MenuIcon,
  SearchIcon,
  UploadIcon,
} from "../components/Icons";
import styles from "./SubPage.module.css";

const SORTS = [
  ["download_count", "인기순"],
  ["trending_downloads", "요즘 뜨는"],
  ["created_at", "최신순"],
  ["star_count", "별 많은 순"],
] as const;
type Sort = (typeof SORTS)[number][0];

interface HubSearchResult {
  cards: HubCard[];
  warnings: string[];
  page: number;
  hasMore: boolean;
  total: number | null;
}
const PAGE_SIZE = 24;

export function HubPage() {
  const { setMobileMenuOpen, uploadImportFile, refreshCharacters, toast } = useSpoonStore();
  const [sites, setSites] = useState<CuratedSite[]>([]);
  const [query, setQuery] = useState("");
  /** English tags the cards must have, and tags to hide. The chips show them in Korean. */
  const [tags, setTags] = useState<string[]>(["Fantasy"]);
  const [excludes, setExcludes] = useState<string[]>([]);
  const [groupId, setGroupId] = useState(HUB_TAG_GROUPS[0].id);
  const [tagsOpen, setTagsOpen] = useState(true);
  const [translate, setTranslate] = useState(true);
  const [cards, setCards] = useState<HubCard[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("download_count");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void api<CuratedSite[]>("/api/hub/sites").then(setSites);
    void runSearch("", true, ["Fantasy"], []);
  }, []);

  /** Any new search starts on page 1; only the page buttons pass a page. */
  const runSearch = async (q = query, tr = translate, inc = tags, exc = excludes, pg = 1, so: Sort = sort) => {
    // A Korean tag name typed into the box ("집사") becomes its English tag.
    const asTag = hubTopicForLabel(q);
    if (asTag) {
      q = "";
      if (!inc.includes(asTag)) inc = [...inc, asTag];
      setQuery("");
      setTags(inc);
    }
    setLoading(true);
    try {
      const params = new URLSearchParams({ q, translate: String(tr), page: String(pg), sort: so });
      if (inc.length) params.set("tags", inc.join(","));
      if (exc.length) params.set("exclude", exc.join(","));
      const res = await api<HubSearchResult>(`/api/hub/search?${params.toString()}`);
      setCards(res.cards);
      setWarnings(res.warnings);
      setPage(res.page ?? pg);
      setHasMore(Boolean(res.hasMore));
      setTotal(res.total ?? null);
    } catch (e) {
      toast(e instanceof Error ? e.message : "검색 실패");
    } finally {
      setLoading(false);
    }
  };

  const toggleTag = (topic: string, kind: "include" | "exclude") => {
    if (kind === "include") {
      const next = tags.includes(topic) ? tags.filter((x) => x !== topic) : [...tags, topic].slice(-10);
      setTags(next);
      void runSearch(query, translate, next, excludes);
    } else {
      const next = excludes.includes(topic) ? excludes.filter((x) => x !== topic) : [...excludes, topic].slice(-10);
      setExcludes(next);
      void runSearch(query, translate, tags, next);
    }
  };
  const clearTags = () => {
    setTags([]);
    setExcludes([]);
    void runSearch(query, translate, [], []);
  };
  const group = HUB_TAG_GROUPS.find((g) => g.id === groupId) ?? HUB_TAG_GROUPS[0];

  const goPage = async (pg: number) => {
    await runSearch(query, translate, tags, excludes, pg);
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const pageCount = total !== null ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : null;

  const handleImportCard = async (card: HubCard) => {
    if (!card.downloadUrl) {
      window.open(card.sourceUrl, "_blank");
      return;
    }
    setImportingId(card.id);
    try {
      const res = await api<{ name: string; details: string }>("/api/hub/import", {
        method: "POST",
        body: JSON.stringify({
          downloadUrl: card.downloadUrl,
          source: card.source,
          autoTranslate: translate,
        }),
      });
      await refreshCharacters();
      toast(`"${res.name}"을(를) 내 보관함에 담았어요!`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "담기에 실패했어요. 사이트에서 PNG를 직접 받아 끌어다 놓아주세요.");
    } finally {
      setImportingId(null);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <button className="btn btn-ghost btn-icon mobile-only" onClick={() => setMobileMenuOpen(true)}>
            <MenuIcon size={18} />
          </button>
          <CompassIcon size={18} />
          <h1>봇카드 탐색 허브</h1>
        </div>
        <label className={styles.togglePill}>
          <GlobeIcon size={14} />
          <span>한국어 자동 번역</span>
          <input
            type="checkbox"
            checked={translate}
            onChange={(e) => {
              setTranslate(e.target.checked);
              void runSearch(query, e.target.checked);
            }}
          />
        </label>
      </header>

      <div className={styles.scroll}>
        <div className={styles.inner}>
          {sites.length > 0 && (
            <div className={styles.siteStrip}>
              <span className={styles.siteStripLabel}>사이트 바로가기</span>
              {sites.map((s) => (
                <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className={styles.siteStripLink} title={s.tip}>
                  {s.name}
                  <ExternalLinkIcon size={11} />
                </a>
              ))}
            </div>
          )}

          {/* Live API Search */}
          <div className="card" style={{ padding: 18 }} ref={resultsRef}>
            <div style={{ display: "flex", gap: 8 }}>
              <div style={{ position: "relative", flex: 1 }}>
                <input
                  className="input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void runSearch()}
                  placeholder="이름·키워드 검색 (영어가 잘 찾아져요: academy, knight...)"
                />
              </div>
              <select
                className="select"
                style={{ width: "auto" }}
                value={sort}
                aria-label="정렬"
                onChange={(e) => {
                  const so = e.target.value as Sort;
                  setSort(so);
                  void runSearch(query, translate, tags, excludes, 1, so);
                }}
              >
                {SORTS.map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
              <button className="btn btn-primary" disabled={loading} onClick={() => void runSearch()}>
                <SearchIcon size={15} />
                <span>{loading ? "검색 중..." : "검색"}</span>
              </button>
            </div>
            <div className={styles.tagBox}>
              <button type="button" className={styles.tagHead} onClick={() => setTagsOpen((v) => !v)} aria-expanded={tagsOpen}>
                <span className={styles.tagHeadTitle}>태그로 찾기</span>
                <span className={styles.mutedText}>
                  {tags.length + excludes.length > 0 ? `${tags.length + excludes.length}개 고름` : "한글 태그를 누르면 영어 태그로 찾아요"}
                </span>
                <ChevronDownIcon size={15} className={tagsOpen ? styles.chevOpen : styles.chevClosed} />
              </button>
              {tagsOpen && (
                <>
                  <div className={styles.tagGroups}>
                    {HUB_TAG_GROUPS.map((g) => {
                      const picked = g.tags.filter((tg) => (g.kind === "include" ? tags : excludes).includes(tg.topic)).length;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          className={`${styles.tagGroup} ${g.id === group.id ? styles.tagGroupOn : ""}`}
                          onClick={() => setGroupId(g.id)}
                        >
                          {g.label}
                          {picked > 0 && <span className={styles.tagGroupCount}>{picked}</span>}
                        </button>
                      );
                    })}
                  </div>
                  <div className={styles.tagChips}>
                    {group.tags.map((tg) => {
                      const on = (group.kind === "include" ? tags : excludes).includes(tg.topic);
                      return (
                        <button
                          key={tg.topic}
                          type="button"
                          className={`${styles.tagChip} ${on ? (group.kind === "include" ? styles.tagChipOn : styles.tagChipEx) : ""}`}
                          onClick={() => toggleTag(tg.topic, group.kind)}
                          aria-pressed={on}
                        >
                          {group.kind === "exclude" && <span aria-hidden>⊘</span>}
                          {tg.label}
                        </button>
                      );
                    })}
                  </div>
                  {group.kind === "exclude" && (
                    <p className={styles.mutedText} style={{ margin: "8px 0 0" }}>
                      고른 태그가 붙은 카드는 결과에서 빼요.
                    </p>
                  )}
                </>
              )}
              {tags.length + excludes.length > 0 && (
                <div className={styles.tagPicked}>
                  {tags.map((tp) => (
                    <button key={`i-${tp}`} type="button" className={`${styles.tagChip} ${styles.tagChipOn}`} onClick={() => toggleTag(tp, "include")}>
                      {hubTagLabel(tp)}
                      <CloseIcon size={11} />
                    </button>
                  ))}
                  {excludes.map((tp) => (
                    <button key={`x-${tp}`} type="button" className={`${styles.tagChip} ${styles.tagChipEx}`} onClick={() => toggleTag(tp, "exclude")}>
                      <span aria-hidden>⊘</span>
                      {hubTagLabel(tp)}
                      <CloseIcon size={11} />
                    </button>
                  ))}
                  <button type="button" className={styles.tagClear} onClick={clearTags}>
                    모두 지우기
                  </button>
                </div>
              )}
              {tags.length > 1 && <p className={styles.mutedText} style={{ margin: "8px 0 0" }}>고른 태그를 모두 가진 카드만 보여요.</p>}
            </div>

            {!loading && cards.length === 0 && warnings.length === 0 && (
              <p className={styles.mutedText} style={{ marginTop: 12 }}>
                맞는 카드가 없어요. 태그를 하나 빼 보세요.
              </p>
            )}

            {warnings.length > 0 && (
              <p className={styles.mutedText} style={{ marginTop: 8 }}>
                안내: {warnings.join(" / ")} (아래 9개 사이트에서 직접 PNG를 받아 창에 끌어다 놓으실 수도 있어요!)
              </p>
            )}

            {cards.length > 0 && (
              <p className={styles.mutedText} style={{ margin: "14px 0 0" }}>
                {total !== null ? `${total.toLocaleString()}개 중 ` : ""}
                {((page - 1) * PAGE_SIZE + 1).toLocaleString()}~{((page - 1) * PAGE_SIZE + cards.length).toLocaleString()}번째 · Character Hub
                검색 결과
              </p>
            )}

            {cards.length > 0 && (
              <div className={styles.hubGrid}>
                {cards.map((c) => (
                  <div key={c.id} className={styles.hubCard}>
                    <div className={styles.hubThumb}>
                      {c.avatarUrl ? (
                        <img src={c.avatarUrl} alt={c.name} loading="lazy" />
                      ) : (
                        <div className={styles.hubPlaceholder}>{c.name.slice(0, 1)}</div>
                      )}
                      <span className={styles.hubSource}>{c.source}</span>
                    </div>
                    <div className={styles.hubBody}>
                      <div className={styles.hubTitle}>{c.name}</div>
                      <p className={styles.hubDesc}>{c.tagline || c.description}</p>
                      <div className={styles.hubTags}>
                        {c.tags.slice(0, 3).map((t) => (
                          <span key={t} className="badge">
                            #{hubTagLabel(t)}
                          </span>
                        ))}
                      </div>
                      <div style={{ display: "flex", gap: 6, marginTop: "auto", paddingTop: 8 }}>
                        <button
                          className="btn btn-soft btn-sm"
                          style={{ flex: 1 }}
                          disabled={importingId === c.id}
                          onClick={() => void handleImportCard(c)}
                        >
                          <DownloadIcon size={13} />
                          <span>{importingId === c.id ? "담는 중..." : "보관함에 담기"}</span>
                        </button>
                        <a
                          href={c.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-surface btn-icon"
                          title="원본 페이지 열기"
                        >
                          <ExternalLinkIcon size={13} />
                        </a>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {(page > 1 || hasMore) && (
              <div className={styles.pager}>
                <button className="btn btn-surface btn-sm" disabled={loading || page <= 1} onClick={() => void goPage(1)}>
                  처음
                </button>
                <button className="btn btn-surface btn-sm" disabled={loading || page <= 1} onClick={() => void goPage(page - 1)}>
                  ← 이전
                </button>
                <span className={styles.pagerNow}>
                  {loading ? "불러오는 중..." : `${page.toLocaleString()}${pageCount ? ` / ${pageCount.toLocaleString()}` : ""} 페이지`}
                </span>
                <button className="btn btn-surface btn-sm" disabled={loading || !hasMore} onClick={() => void goPage(page + 1)}>
                  다음 →
                </button>
              </div>
            )}
          </div>

          {/* 9 Curated Bot Card Sites */}
          <div>
            <div className={styles.rowBetween} style={{ marginBottom: 12 }}>
              <h2 className={styles.sectionTitle}>인기 봇카드 사이트 모음 ({sites.length}곳)</h2>
              <div>
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  accept=".png,.json,.charx"
                  style={{ display: "none" }}
                  onChange={async (e) => {
                    if (!e.target.files) return;
                    for (const f of Array.from(e.target.files)) await uploadImportFile(f);
                    e.target.value = "";
                  }}
                />
                <button className="btn btn-surface btn-sm" onClick={() => fileRef.current?.click()}>
                  <UploadIcon size={14} />
                  <span>받은 카드 바로 올리기</span>
                </button>
              </div>
            </div>

            <div className={styles.siteGrid}>
              {sites.map((s) => (
                <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className={styles.siteCard}>
                  <div className={styles.rowBetween}>
                    <strong style={{ fontSize: 13.5 }}>{s.name}</strong>
                    <span className={`badge ${s.supportsInAppSearch ? "badge-accent" : ""}`}>{s.badge}</span>
                  </div>
                  <p className={styles.mutedText} style={{ margin: "6px 0 10px" }}>
                    {s.tip}
                  </p>
                  <div className={styles.siteLink}>
                    <span>사이트 구경하기</span>
                    <ExternalLinkIcon size={13} />
                  </div>
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
