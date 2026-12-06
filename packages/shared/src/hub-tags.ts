/**
 * Ready-made tags for the bot card hub. The screen shows the Korean label; the search sends the
 * English tag (Character Hub "topics"). Every tag here returns cards in the all-ages search.
 */
export interface HubTag {
  /** English tag sent to the search. */
  topic: string;
  /** What the screen shows. */
  label: string;
}

export interface HubTagGroup {
  id: string;
  label: string;
  /** "exclude" groups hide cards with the tag instead of asking for it. */
  kind: "include" | "exclude";
  tags: HubTag[];
}

const t = (topic: string, label: string): HubTag => ({ topic, label });

export const HUB_TAG_GROUPS: HubTagGroup[] = [
  {
    id: "who",
    label: "시점·대상",
    kind: "include",
    tags: [
      t("Female", "여성"),
      t("Male", "남성"),
      t("AnyPOV", "모든 시점"),
      t("FemPOV", "여성 유저 시점"),
      t("MalePOV", "남성 유저 시점"),
      t("OC", "자작캐(OC)"),
      t("Multiple Characters", "군상극·여러 인물"),
      t("Scenario", "시나리오"),
    ],
  },
  {
    id: "relation",
    label: "관계",
    kind: "include",
    tags: [
      t("Childhood Friend", "소꿉친구"),
      t("Enemies to Lovers", "혐관→연인"),
      t("Friends to Lovers", "친구→연인"),
      t("Slowburn", "슬로우번"),
      t("Arranged Marriage", "정략결혼"),
      t("Roommate", "동거·룸메이트"),
      t("Age Gap", "나이 차이"),
      t("Forbidden Love", "금지된 사랑"),
      t("Family", "가족"),
      t("Possessive", "집착"),
      t("Protective", "보호 본능"),
      t("Clingy", "껌딱지"),
      t("Gay", "BL·게이"),
      t("Lesbian", "GL·레즈비언"),
      t("Bisexual", "양성애"),
    ],
  },
  {
    id: "genre",
    label: "장르",
    kind: "include",
    tags: [
      t("Romance", "로맨스"),
      t("Fantasy", "판타지"),
      t("Sci-Fi", "SF"),
      t("Horror", "호러·공포"),
      t("Comedy", "코미디"),
      t("Drama", "드라마"),
      t("Mystery", "미스터리·추리"),
      t("Thriller", "스릴러"),
      t("Slice of Life", "일상물"),
      t("Adventure", "모험"),
      t("Action", "액션"),
      t("Historical", "시대물·역사"),
      t("Modern", "현대물"),
      t("Supernatural", "초자연·오컬트"),
      t("Isekai", "이세계"),
      t("Cyberpunk", "사이버펑크"),
      t("Post-Apocalyptic", "아포칼립스"),
      t("Wholesome", "힐링"),
      t("Fluff", "달달함"),
      t("Angst", "앵스트·아픔"),
    ],
  },
  {
    id: "personality",
    label: "성격",
    kind: "include",
    tags: [
      t("Yandere", "얀데레"),
      t("Tsundere", "츤데레"),
      t("Kuudere", "쿨데레"),
      t("Dandere", "단데레"),
      t("Deredere", "데레데레"),
      t("Shy", "수줍음"),
      t("Cold", "차가움"),
      t("Introvert", "내향적"),
      t("Extrovert", "외향적"),
      t("Kind", "다정함"),
      t("Cute", "귀여움"),
      t("Genius", "천재"),
      t("Villain", "빌런·악역"),
      t("Hero", "영웅·히어로"),
      t("Delinquent", "불량·일진"),
    ],
  },
  {
    id: "role",
    label: "신분·직업",
    kind: "include",
    tags: [
      t("Royalty", "왕족"),
      t("Noble", "귀족"),
      t("Prince", "왕자"),
      t("Princess", "공주"),
      t("Knight", "기사"),
      t("Butler", "집사"),
      t("Maid", "메이드"),
      t("Teacher", "선생님"),
      t("Student", "학생"),
      t("School", "학교"),
      t("Office", "회사"),
      t("Boss", "상사"),
      t("Rich", "재벌·부자"),
      t("Mafia", "마피아·조직"),
      t("Military", "군인"),
      t("Idol", "아이돌"),
      t("Celebrity", "연예인"),
      t("Athlete", "운동선수"),
      t("Detective", "탐정"),
      t("Doctor", "의사"),
      t("Bodyguard", "경호원"),
      t("Witch", "마녀"),
      t("Pirate", "해적"),
    ],
  },
  {
    id: "race",
    label: "종족",
    kind: "include",
    tags: [
      t("Vampire", "뱀파이어"),
      t("Demon", "악마"),
      t("Angel", "천사"),
      t("Elf", "엘프"),
      t("Dragon", "드래곤"),
      t("Monster", "몬스터"),
      t("Monster Girl", "몬스터걸"),
      t("Kemonomimi", "동물 귀·수인"),
      t("Furry", "퍼리"),
      t("Werewolf", "늑대인간"),
      t("Ghost", "유령"),
      t("Robot", "로봇"),
      t("Alien", "외계인"),
    ],
  },
  {
    id: "source",
    label: "원작",
    kind: "include",
    tags: [
      t("Anime", "애니메이션"),
      t("Game Characters", "게임"),
      t("Movies & TV", "영화·드라마"),
      t("Books", "소설·책"),
      t("Comics", "코믹스"),
      t("Manhwa", "웹툰·만화"),
    ],
  },
  {
    id: "warn",
    label: "빼고 보기",
    kind: "exclude",
    tags: [
      t("Violence", "폭력 묘사"),
      t("Trauma", "트라우마"),
      t("Dark", "어두운 내용"),
      t("Dead Dove", "매운맛(데드도브)"),
      t("Death", "죽음"),
      t("Cheating", "바람·불륜"),
      t("Horror", "호러·공포"),
    ],
  },
];

const LABELS = new Map<string, string>();
for (const g of HUB_TAG_GROUPS) for (const tag of g.tags) LABELS.set(tag.topic.toLowerCase(), tag.label);

/** The Korean label for an English tag, or the tag itself when there is none. */
export function hubTagLabel(topic: string): string {
  return LABELS.get(topic.trim().toLowerCase()) ?? topic;
}

/** The English tag for a Korean label typed into the search box, if it is one of the ready-made tags. */
export function hubTopicForLabel(label: string): string | null {
  const want = label.trim().replace(/\s+/g, "");
  if (!want) return null;
  for (const g of HUB_TAG_GROUPS) {
    if (g.kind !== "include") continue;
    for (const tag of g.tags) {
      const names = tag.label.split(/[·()]/).map((s) => s.replace(/\s+/g, "")).filter(Boolean);
      if (tag.label.replace(/\s+/g, "") === want || names.includes(want)) return tag.topic;
    }
  }
  return null;
}

/** Keeps only safe-looking tag text (letters, numbers, spaces and & / ' -), at most 10 tags. */
export function cleanHubTopics(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const v = part.trim();
    if (!v || v.length > 40 || !/^[\p{L}\p{N} &/'-]+$/u.test(v)) continue;
    if (!out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
    if (out.length >= 10) break;
  }
  return out;
}
