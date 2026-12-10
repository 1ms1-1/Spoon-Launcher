import React, { useEffect, useRef, useState } from "react";
import { useSpoonStore, type PageId } from "../store/useSpoonStore";
import {
  ArrowLeftIcon,
  BookOpenIcon,
  BrainIcon,
  ChevronRightIcon,
  GlobeIcon,
  HelpCircleIcon,
  ImageIcon,
  InfoIcon,
  KeyIcon,
  LayersIcon,
  MenuIcon,
  MessageCircleIcon,
  SparklesIcon,
  UsersIcon,
} from "../components/Icons";
import styles from "./GuidePage.module.css";

type TopicId =
  | "start"
  | "connect"
  | "characters"
  | "memory"
  | "preset"
  | "lorebook"
  | "chat"
  | "extras"
  | "foreign"
  | "words";

const TOPICS: Array<{ id: TopicId; icon: React.ReactNode; title: string; sub: string }> = [
  { id: "start", icon: <SparklesIcon size={19} />, title: "처음 시작하기", sub: "연결 → 캐릭터 → 대화, 3단계면 끝" },
  { id: "connect", icon: <KeyIcon size={19} />, title: "AI 연결, 뭘 골라야 해요?", sub: "무료·유료, 회사별 차이" },
  { id: "characters", icon: <UsersIcon size={19} />, title: "캐릭터 찾기·만들기", sub: "탐색 허브, 제작실, 파일로 가져오기" },
  { id: "memory", icon: <BrainIcon size={19} />, title: "기억 (요약·줄거리)", sub: "긴 대화를 잊지 않는 방법" },
  { id: "preset", icon: <LayersIcon size={19} />, title: "프리셋", sub: "AI에게 주는 글쓰기 규칙" },
  { id: "lorebook", icon: <BookOpenIcon size={19} />, title: "로어북", sub: "낱말이 나오면 떠올리는 설정 사전" },
  { id: "chat", icon: <MessageCircleIcon size={19} />, title: "대화 화면 사용법", sub: "다시 쓰기·고치기·분기·숨기기" },
  { id: "extras", icon: <ImageIcon size={19} />, title: "사진·모델·삽화·캡쳐·영수증", sub: "입력창과 답 아래 도구들" },
  { id: "foreign", icon: <GlobeIcon size={19} />, title: "외국어로 받기", sub: "영어·일본어·중국어로 받고 한국어로 보기" },
  { id: "words", icon: <InfoIcon size={19} />, title: "낱말 풀이", sub: "토큰, 컨텍스트, 페르소나…" },
];

/** A button inside the help text that jumps to the place it talks about. */
function GoButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" className={`btn btn-primary btn-sm ${styles.go}`} onClick={onClick}>
      {children}
    </button>
  );
}

function TopicBody({ id }: { id: TopicId }) {
  const { setPage, openSettings, setOnboardingOpen } = useSpoonStore();
  const go = (page: PageId) => setPage(page);

  switch (id) {
    case "start":
      return (
        <>
          <p>
            스푼 런처는 내 컴퓨터에서 돌아가는 AI 채팅 앱이에요. 플랫폼과 거의 똑같이 쓰면 되고, 다른 점은 딱 하나 —{" "}
            <b>AI를 직접 연결</b>한다는 거예요.
          </p>
          <h3>1. AI 연결</h3>
          <p>
            왼쪽 메뉴 맨 위의 <b>가이드</b> 단추를 누르면 연결을 차근차근 도와줘요. 나중에 더 붙이고 싶으면{" "}
            <b>설정 › 텍스트 API › + 새 API 연결</b>에서 해요.
          </p>
          <h3>2. 캐릭터 고르기</h3>
          <p>
            홈에 샘플 캐릭터가 있어요. 다른 곳에서 받은 캐릭터 카드(PNG·JSON)가 있다면 홈 화면에 <b>끌어다 놓기</b>만 하면
            돼요.
          </p>
          <h3>3. 대화하기</h3>
          <p>
            캐릭터를 누르고 대화를 시작해요. 말을 걸면 답이 와요. 마음에 안 들면 <b>다시 생성(↻)</b>을 눌러 새 답을 받아요.
          </p>
          <div className={styles.figure}>
            <b>💡 키가 아직 없어요</b>
            <p className="small">
              가이드에서 <b>키 없이 연습 모드로 둘러보기</b>를 고르면 화면을 먼저 구경할 수 있어요. 연습 모드는 진짜 AI가
              아니라 미리 정해 둔 답을 보여 줘요.
            </p>
          </div>
          <h3>스푼 런처 끄고 켜기</h3>
          <p>
            스푼 런처를 켠 검은 창(터미널)이 켜져 있는 동안만 쓸 수 있어요. 끄려면 그 창을 닫거나 <b>Ctrl + C</b>를 눌러요.
            다시 켜려면 <b>start-spoon.bat</b>을 한 번 더 실행하면 돼요. 대화는 그대로 남아 있어요.
          </p>
          <p>
            휴대폰(안드로이드)에 설치했다면 Termux 앱이 그 검은 창이에요. 끄려면 화면 아래 <b>CTRL</b>을 누른 채 <b>C</b>,
            다시 켜려면 Termux에서 <b>spoon</b>을 입력하거나 홈 화면의 스푼런처 위젯을 누르면 돼요.
          </p>
          <GoButton onClick={() => setOnboardingOpen(true)}>연결 가이드 열기</GoButton>
        </>
      );
    case "connect":
      return (
        <>
          <p>AI 회사마다 글솜씨·속도·값이 달라요. 처음이라면 이렇게 골라 보세요.</p>
          <div className={styles.figure}>
            <b>돈을 안 쓰고 먼저 써 보고 싶어요</b>
            <ul>
              <li>
                <b>Google Gemini 키</b> — 무료로 쓸 수 있는 모델(Flash 계열 등)이 있어요. 하루에 쓸 수 있는 양이 정해져 있고,
                무료로 보낸 글은 구글이 서비스 개선에 쓸 수 있어요. 상위 모델은 결제한 키가 필요해요.
              </li>
              <li>
                <b>OpenRouter 무료 모델</b> — 이름 끝에 <code>:free</code>가 붙은 모델이에요. 하루 50번 정도까지 써요(10달러
                넘게 충전한 적이 있으면 더 많이).
              </li>
              <li>
                <b>연습 모드</b> — 가입 없이 바로 되지만 진짜 AI가 아니라서, 화면을 둘러보는 용도예요.
              </li>
            </ul>
            <p>
              <b>글을 잘 쓰는 AI가 좋아요</b>
              <br />
              <b>Claude</b>(Anthropic)나 <b>Gemini 상위 모델</b>이 롤플레이 글솜씨가 좋은 편이에요. 미리 충전한 만큼 써요.
            </p>
            <p>
              <b>여러 회사를 바꿔 가며 쓰고 싶어요</b>
              <br />
              <b>OpenRouter</b>나 <b>NanoGPT</b> 키 하나로 여러 회사 모델을 골라 써요.
            </p>
            <p>
              <b>다른 곳도 있어요</b>
              <br />
              AI를 빌려주는 업체(프로바이더)가 많아요. 업체가 <b>"OpenAI 호환" 주소와 키</b>를 준다면 연결할 때{" "}
              <b>직접 연결 (OpenAI 호환)</b>을 골라 넣으면 돼요.
            </p>
          </div>
          <p className={styles.faint}>2026년 12월 기준이에요. 무료 조건은 회사 사정에 따라 자주 바뀌어요.</p>
          <h3>키가 뭐예요?</h3>
          <p>
            AI 회사가 "이 사람이 쓰는 거예요"를 알아보는 비밀번호 같은 글자예요. 그래서 <b>남에게 보여 주면 안 돼요.</b> 스푼
            런처는 키를 이 기기에만 암호화해서 저장하고, AI 회사에 말을 보낼 때만 써요.
          </p>
          <h3>요금은 얼마나 나와요?</h3>
          <p>
            보통 주고받은 글자 양(토큰)만큼 나와요. 긴 프리셋, 긴 답, 기억 정리, 번역은 조금씩 더 써요. 답마다 붙는{" "}
            <b>영수증</b>과 <b>설정 › 사용 내역</b>에서 얼마나 썼는지 볼 수 있어요.
          </p>
          <GoButton onClick={() => openSettings("text_api")}>AI 연결하러 가기</GoButton>
        </>
      );
    case "characters":
      return (
        <>
          <h3>봇카드 탐색 허브</h3>
          <p>
            왼쪽 메뉴의 <b>봇카드 탐색 허브</b>에서 여러 공개 사이트의 캐릭터를 찾아보고, 한국어 번역을 거쳐 바로 담을 수
            있어요.
          </p>
          <h3>파일로 가져오기</h3>
          <p>
            다른 곳에서 받은 캐릭터 카드(PNG·JSON·CHARX), 프리셋, 로어북, 대화 기록(JSONL)을 홈 화면에 <b>끌어다 놓으면</b>{" "}
            알아서 알맞은 곳에 넣어 줘요.
          </p>
          <h3>캐릭터 만들기</h3>
          <p>
            <b>캐릭터 만들기</b>에서 한 줄 아이디어만 적어도 AI가 초안을 써 줘요. 옆의 <b>AI 제작 상담실</b>에서는 편집자와
            이야기하듯 설정을 점검하고, 마음에 드는 수정안을 한 번에 반영할 수 있어요. 상담 내용은 초기화를 누르기 전까지
            카드마다 남아 있어요.
          </p>
          <div className={styles.row}>
            <GoButton onClick={() => go("hub")}>탐색 허브 열기</GoButton>
            <GoButton onClick={() => go("studio")}>캐릭터 만들기</GoButton>
          </div>
        </>
      );
    case "memory":
      return (
        <>
          <p>
            AI는 한 번에 읽을 수 있는 양(컨텍스트)이 정해져 있어요. 대화가 길어지면 앞부분이 잘려서 <b>잊어버려요</b>. 기억
            기능은 이걸 막아 줘요.
          </p>
          <div className={styles.figure}>
            <div className={styles.memMeter}>
              <span className={styles.mLong} style={{ width: "42%" }} />
              <span className={styles.mShort} style={{ width: "30%" }} />
              <span className={styles.mRaw} style={{ width: "28%" }} />
            </div>
            <div className={styles.memLegend}>
              <span>
                <i className={styles.mLong} />
                장기 줄거리
              </span>
              <span>
                <i className={styles.mShort} />
                최근 단기 요약
              </span>
              <span>
                <i className={styles.mRaw} />
                최근 대화 원문
              </span>
            </div>
          </div>
          <h3>어떻게 동작해요?</h3>
          <ol>
            <li>
              <b>단기 요약</b> — 대화가 몇 개 쌓일 때마다 그 장면을 짧게 요약해 둬요.
            </li>
            <li>
              <b>장기 줄거리</b> — 단기 요약이 많이 쌓이면, 오래된 요약을 하나의 줄거리로 묶어요. 이야기가 아주 길어져
              줄거리도 많아지면, 오래된 줄거리끼리 <b>앞 이야기</b> 하나로 한 번 더 묶어요.
            </li>
            <li>
              <b>장면 보드</b> — 지금 장면에 누가 있는지, 다가오는 일정, 아직 지키지 않은 약속을 따로 적어 둬요.
            </li>
          </ol>
          <p>
            AI에게는 <b>장기 줄거리 + 최근 단기 요약 + 최근 대화 원문</b>을 함께 보내요. 그래서 오래된 일도 기억하면서, 요금은
            아껴져요. 아직 요약되지 않은 대화는 언제나 원문으로 가고, 기억 분량이 넘치면 가장 오래된 줄거리부터 빠져서 방금
            일어난 일은 잊지 않아요.
          </p>
          <p>
            요약 모델에게는 성인 장면이나 잔혹한 장면도 요약해도 괜찮고, 세부 묘사는 옮겨 적지 않아도 된다고 알려 줘요.
            그래서 그런 장면은 <b>무슨 일이 있었고 인물들 사이가 어떻게 달라졌는지</b> 위주로 요약돼요. 요약 모델이 그런
            장면에서 요약을 거절하는 일을 줄여 줘요. 그래도 계속 거절하면 <b>기억 관리</b> 창에서 기억 모델을 다른 모델로
            바꿔 보세요.
          </p>
          <p>
            요약에는 세부가 빠질 수 있어서, 기억에 없는 지난 일은 지어내지 말고 흐릿하면 캐릭터답게 모른다고 하거나 되물어 보라고
            AI에게 함께 알려 줘요.
          </p>
          <h3>켜는 법</h3>
          <p>
            채팅방 오른쪽 위 <b>대화 설정 → 기억 관리 (단기 · 장기)</b>에서 <b>이 방에서 자동 기억 사용</b>을 켜요. 처음 값
            그대로도 대부분 충분해요.
          </p>
          <h3>세부 조정 값</h3>
          <ul>
            <li>
              <b>단기 요약 주기</b> — 메시지가 이만큼 쌓일 때마다 요약해요
            </li>
            <li>
              <b>이번 턴에 보낼 최근 단기 요약 수</b> — 줄거리로 묶인 뒤에도 따로 보여 주는 최근 요약 수
            </li>
            <li>
              <b>장기 줄거리 압축 기준</b> — 단기 요약이 이만큼 모이면 줄거리로 합쳐요
            </li>
            <li>
              <b>통으로 보내는 최신 로그 수</b> — 요약하지 않고 원문 그대로 보내는 최근 메시지 수
            </li>
            <li>
              <b>요약 길이 · 요약 전용 지침</b> — 요약을 얼마나 길게, 무엇을 꼭 남길지
            </li>
            <li>
              <b>기억 생성 전용 모델</b> — 요약만 싸고 빠른 모델에게 맡길 수 있어요
            </li>
          </ul>
          <p>요약이 틀렸다면 기억 관리에서 직접 고치거나 다시 만들 수 있어요.</p>
          <p>
            기억 카드의 <b>~120/200 tok</b> 표시는 지금 길이와 권장 길이예요. 권장보다 길면 빨간색이 되지만, 잘리지 않고
            그대로 저장되고 AI에게도 그대로 가요. 기억 예산을 아끼고 싶을 때만 줄여 주세요.
          </p>
        </>
      );
    case "preset":
      return (
        <>
          <p>
            <b>프리셋</b>은 AI에게 매번 함께 보내는 "글쓰기 규칙 묶음"이에요. 같은 캐릭터라도 프리셋에 따라 답의 길이·문체·
            분위기가 달라져요.
          </p>
          <div className={styles.figure}>
            <p>
              <b>소설형 롤플레이 기본 지침</b> — 롤플 방에서 쓰는 소설체 답
            </p>
            <p>
              <b>메신저 톡 기본 지침</b> — 톡 방에서 쓰는 짧은 메신저 말투
            </p>
          </div>
          <p>
            다른 사람이 만든 프리셋 파일(JSON)도 가져올 수 있어요. <b>보관함 › 프리셋</b>에서 블록 순서와 글을 고칠 수 있어요. 답 길이(토큰)는
            2단계부터, 온도(창의성)는 3단계에서 보여요.
          </p>
          <GoButton onClick={() => go("library")}>보관함 열기</GoButton>
        </>
      );
    case "lorebook":
      return (
        <>
          <p>
            <b>로어북</b>은 이야기 속 사전이에요. "기사단", "성소" 같은 낱말(키워드)과 그 설명을 적어 두면, 대화에 그 낱말이
            나올 때만 설명을 AI에게 보여 줘요.
          </p>
          <div className={styles.figure}>
            <p>
              <b>키워드</b>: 백은기사단, 기사단
            </p>
            <p>
              <b>내용</b>: 국왕 직속 기사단. 은빛 갑옷과 진홍 망토가 상징.
            </p>
            <p className={styles.faint}>→ 대화에 "기사단"이 나오면 AI가 이 설명을 떠올려요.</p>
          </div>
          <p>
            설정이 많아도 필요한 것만 보내서 AI가 헷갈리지 않고, 요금도 아껴져요. 세계관 기본 설정처럼 늘 필요한 건{" "}
            <b>항상 넣기</b>로 두면 돼요.
          </p>
          <GoButton onClick={() => go("library")}>로어북 열기 (보관함)</GoButton>
        </>
      );
    case "chat":
      return (
        <>
          <ul>
            <li>
              <b>↻ 다시 생성</b> — 마지막 답을 새로 받아요. ‹ 1/2 › 로 예전 답과 오갈 수 있어요.
            </li>
            <li>
              <b>✎ 수정</b> — AI의 답이든 내 말이든 직접 고쳐요. AI는 고친 내용을 사실로 알아요.
            </li>
            <li>
              <b>이어 쓰기</b> — 답이 짧게 끊겼을 때 뒤를 이어 받아요. 입력창을 비워 두고 보내도 이어 써요.
            </li>
            <li>
              <b>분기</b> — 이 시점에서 다른 전개를 시험하는 새 방을 만들어요. 원래 방은 그대로예요.
            </li>
            <li>
              <b>삭제 · 휴지통</b> — 메시지 하나만, 그 뒤로 전부, 또는 여러 답 중 지금 보이는 답만 지울 수 있어요. 지운 건 30일 동안
              방 메뉴(☰) › 설정 › 휴지통에서 되살릴 수 있어요.
            </li>
            <li>
              <b>지시</b> — 이번 턴에만 AI에게 따로 주는 부탁 (예: 조금 더 다정하게)
            </li>
            <li>
              <b>대필</b> — 내 대사를 AI가 대신 써 줘요
            </li>
            <li>
              <b>*행동* "대사"</b> — 누르면 별표·따옴표를 넣어 줘요
            </li>
          </ul>
          <p>
            휴대폰에서는 자주 안 쓰는 도구가 <b>›</b> 단추 안에 접혀 있어요. 최근 대화 목록에서 방 이름을 <b>꾹 누르면</b> 이름
            바꾸기 · 상단 고정 · 삭제를 할 수 있어요.
          </p>
          <p>답을 받는 중에 화면을 꺼도 괜찮아요. 다시 열면 이어서 보여 줘요.</p>
          <h3>롤플 방과 톡 방</h3>
          <p>
            <b>롤플</b>은 소설처럼 긴 장면을, <b>톡</b>은 메신저처럼 짧은 말풍선을 주고받아요. 톡 방에서는 캐릭터가 먼저 말을
            거는 <b>선톡</b>도 켤 수 있어요 (대화 설정 › 캐릭터 선톡).
          </p>
        </>
      );
    case "extras":
      return (
        <>
          <h3>사진 보내기</h3>
          <p>
            입력창의 <b>사진</b> 칩을 누르거나, 사진을 붙여 넣으면 돼요. 한 번에 4장까지예요. 사진도 AI가 읽는 양(토큰)에
            들어가서 요금이 조금 더 들어요. 모든 AI가 사진을 보는 건 아니에요.
          </p>
          <h3>모델 바꾸기</h3>
          <p>
            입력창 아래 오른쪽의 <b>모델 단추</b>를 누르면 모델을 골라요. 자주 쓰는 모델은 <b>핀</b>으로 위쪽에 고정해 두면 한
            번에 바꿀 수 있어요.
          </p>
          <p>
            모델 창 오른쪽 위의 <b>추론</b>(기본 · 낮음 · 보통 · 높음)은 AI가 답하기 전에 얼마나 생각할지 정해요. 모든 모델에
            함께 적용되고, <b>기본</b>은 모델에게 맡겨요. 높을수록 답이 느려지고 토큰을 더 써요. 추론 수준을 고를 수 없는
            모델을 고르면 흐리게 막혀요. 중계 서비스가 추론 수준을 받지 않으면, 스푼 런처가 알아서 빼고 다시 보내요.
          </p>
          <h3>영수증 · 사용 내역</h3>
          <p>
            AI 답 아래 영수증 단추를 누르면 그 답에 쓴 토큰 수와 대략의 요금을 보여 줘요. 최근에 AI를 부른 기록은{" "}
            <b>설정 › 사용 내역</b>에서 볼 수 있어요. 요금은 공개 가격표로 어림한 값이라 실제 청구와 조금 다를 수 있어요.
          </p>
          <h3>삽화 그리기</h3>
          <p>
            대화 AI가 장면을 읽고 그림 설명을 쓰면, 그림 AI가 그려서 답 아래에 붙여요. 그릴 곳(NovelAI·PixAI 등)과{" "}
            <b>자동 삽화</b>는 <b>설정 › 이미지 생성</b>에서 정해요. 그림은 AI에게 다시 보내지 않아요.
          </p>
          <h3>장면 캡쳐</h3>
          <p>마음에 드는 장면을 골라 예쁜 그림(PNG)으로 저장해요. 카메라 단추를 눌러 보세요.</p>
          <div className={styles.row}>
            <GoButton onClick={() => openSettings("usage")}>사용 내역 보기</GoButton>
            <GoButton onClick={() => openSettings("image_api")}>이미지 생성 설정</GoButton>
          </div>
        </>
      );
    case "foreign":
      return (
        <>
          <p>
            영어·일본어·중국어 롤플을 즐기고 싶은데 읽기는 한국어가 편하다면 이 기능을 써 보세요. <b>2단계</b>부터 열려요.
          </p>
          <ol>
            <li>
              채팅방 입력창 아래 <b>출력 언어</b> 칩(🌐)을 눌러요.
            </li>
            <li>
              "영어로 받고 한국어로 보기"처럼 원하는 언어를 골라요.
            </li>
            <li>AI는 그 언어로 쓰고, 화면에는 한국어 번역이 보여요.</li>
          </ol>
          <p>
            답 위의 <b>원문 보기</b>를 누르면 원문이, <b>번역 보기</b>를 누르면 다시 번역이 보여요. 번역이 어색하면 답 아래의{" "}
            🌐 단추로 다시 번역할 수 있어요. 한국어 방에서도 외국어로 된 답을 이 단추로 옮길 수 있어요.
          </p>
          <div className={styles.figure}>
            <b>알아 두세요</b>
            <ul>
              <li>AI에게 다시 보내는 대화는 언제나 원문이에요. 번역은 화면에만 보여요.</li>
              <li>번역하느라 AI를 한 번 더 불러서 요금이 조금 더 들어요.</li>
              <li>
                번역만 싼 모델에게 맡기고 싶다면 <b>설정 › 단계</b>의 번역 모델에서 골라요.
              </li>
            </ul>
          </div>
          <GoButton onClick={() => openSettings("unlock")}>단계 · 번역 모델 설정</GoButton>
        </>
      );
    case "words":
      return (
        <dl className={styles.kv}>
          <dt>토큰</dt>
          <dd>AI가 글을 세는 단위. 한글은 대략 한 글자 = 1토큰.</dd>
          <dt>컨텍스트</dt>
          <dd>AI가 한 번에 읽는 양. "기억 범위"라고 불러요.</dd>
          <dt>페르소나</dt>
          <dd>대화 속의 "나". 플랫폼의 프로필.</dd>
          <dt>프리셋</dt>
          <dd>AI에게 주는 글쓰기 규칙 묶음.</dd>
          <dt>로어북</dt>
          <dd>낱말이 나오면 떠올리는 설정 사전.</dd>
          <dt>유저노트</dt>
          <dd>AI가 늘 기억했으면 하는 메모. 방마다 붙였다 뗄 수 있어요.</dd>
          <dt>스와이프</dt>
          <dd>같은 자리에 받은 여러 답. ‹ › 로 넘겨 봐요.</dd>
          <dt>온도</dt>
          <dd>높을수록 엉뚱하고 다양하게, 낮을수록 차분하게. 프리셋 화면의 '창의성'이 이 값이에요.</dd>
          <dt>모델</dt>
          <dd>같은 회사 안의 AI 종류. 글솜씨·속도·값이 달라요.</dd>
          <dt>키 (API 키)</dt>
          <dd>AI 회사가 나를 알아보는 비밀 글자. 남에게 보여 주면 안 돼요.</dd>
        </dl>
      );
  }
}

export function GuidePage() {
  const { setMobileMenuOpen } = useSpoonStore();
  const [topic, setTopic] = useState<TopicId | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const current = TOPICS.find((t) => t.id === topic) ?? null;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [topic]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        {current ? (
          <button className="btn btn-ghost btn-icon" onClick={() => setTopic(null)} aria-label="도움말 목록으로">
            <ArrowLeftIcon size={18} />
          </button>
        ) : (
          <button className="btn btn-ghost btn-icon mobile-only" onClick={() => setMobileMenuOpen(true)} aria-label="메뉴">
            <MenuIcon size={18} />
          </button>
        )}
        {!current && <HelpCircleIcon size={18} />}
        <h1>{current ? current.title : "도움말"}</h1>
      </header>

      <div ref={scrollRef} className={styles.scroll}>
        <div className={styles.inner}>
          {current ? (
            <article className={styles.article}>
              <TopicBody id={current.id} />
            </article>
          ) : (
            <>
              <p className={styles.lead}>궁금한 걸 골라 보세요. 어려운 말 없이 설명할게요.</p>
              <div className={styles.cards}>
                {TOPICS.map((t) => (
                  <button key={t.id} type="button" className={styles.card} onClick={() => setTopic(t.id)}>
                    <span className={styles.ico}>{t.icon}</span>
                    <span className={styles.cardText}>
                      <b>{t.title}</b>
                      <small>{t.sub}</small>
                    </span>
                    <ChevronRightIcon size={18} />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
