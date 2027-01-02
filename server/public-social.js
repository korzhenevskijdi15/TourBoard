"use strict";

// Official TourBoard profiles. Use literal absolute URLs in the public HTML templates as well;
// the public SEO tests keep those crawlable footer links, the lessons and sameAs in sync.
const PUBLIC_SOCIAL_CHANNELS = Object.freeze([
  Object.freeze({ key: "vk", name: "ВКонтакте", url: "https://vk.ru/tourboard_online" }),
  Object.freeze({ key: "telegram", name: "Telegram", url: "https://t.me/tourboard" }),
  Object.freeze({ key: "youtube", name: "YouTube", url: "https://youtube.com/@tourboard" }),
  Object.freeze({ key: "rutube", name: "RUTUBE", url: "https://rutube.ru/channel/84455901/" })
]);

function renderPublicVideoLessons() {
  const links = PUBLIC_SOCIAL_CHANNELS.filter(({ key }) => key === "youtube" || key === "rutube")
    .map(
      ({ key, name, url }) =>
        `<a class="public-video-link" href="${url}" target="_blank" rel="noopener noreferrer"><img src="/images/public-social/${key}.svg" width="22" height="22" alt="" aria-hidden="true"><span>${name}</span></a>`
    )
    .join("");
  return (
    '<section class="public-video-lessons" aria-labelledby="public-video-lessons-title"><div class="public-video-copy"><span class="public-video-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26"><rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m10 9 5 3-5 3Z" fill="currentColor"/></svg></span><div><h2 id="public-video-lessons-title">Видеоуроки TourBoard</h2><p>Пошаговые ролики по работе с сервисом. Выберите удобную площадку.</p></div></div><div class="public-video-links" aria-label="Каналы с видеоуроками">' +
    links +
    "</div></section>"
  );
}

module.exports = { PUBLIC_SOCIAL_CHANNELS, renderPublicVideoLessons };
