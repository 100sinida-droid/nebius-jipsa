// Shared topic catalogue used by the API, the demo data set, and the UI config endpoint.

export const TOPICS = [
  { id: 'waste', label: '생활폐기물', icon: '♻️', description: '분리수거·배출일' },
  { id: 'weather', label: '날씨·특보', icon: '🌡️', description: '한파·대설·미세먼지' },
  { id: 'notice', label: '주민센터', icon: '🏢', description: '공지·증명·민원' },
  { id: 'event', label: '행사·축제', icon: '🎪', description: '축제·강좌·접수' },
  { id: 'holiday', label: '휴무·운영', icon: '🕒', description: '시설 운영시간·휴관' },
  { id: 'traffic', label: '교통·통제', icon: '🚧', description: '공사·통제·우회' },
  { id: 'support', label: '지원·신청', icon: '🧾', description: '지원금·바우처 마감' },
];

export const TOPIC_IDS = TOPICS.map((t) => t.id);

export const TOPIC_BY_ID = Object.fromEntries(TOPICS.map((t) => [t.id, t]));

export const DEFAULT_TOPIC_SELECTION = ['waste', 'weather', 'notice'];

// Sample regions for the UI datalist (generic, not tied to any real user's address).
export const PRESETS = ['서울시 마포구', '부산시 수영구', '대전시 유성구', '경기도 수원시 영통구'];

export function topicLabel(id) {
  return TOPIC_BY_ID[id]?.label ?? '기타';
}

/** Category labels the model may use in its final JSON. */
export const CATEGORY_LABELS = [...TOPICS.map((t) => t.label), '기타'];
