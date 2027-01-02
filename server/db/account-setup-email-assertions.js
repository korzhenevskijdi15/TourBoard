"use strict";

const assert = require("node:assert/strict");

// Verify both MIME alternatives captured from the real account-setup route.
function assertAccountSetupUsefulLinks(message) {
  assert.ok(message, "the account setup email is delivered to the test recipient");
  const plainMarker = message.text.indexOf("Content-Type: text/plain");
  const htmlMarker = message.text.indexOf("Content-Type: text/html");
  assert.ok(plainMarker >= 0 && htmlMarker > plainMarker, "the email has plain-text and HTML alternatives");
  const plain = message.text.slice(plainMarker, htmlMarker);
  const html = message.text.slice(htmlMarker);
  for (const part of [plain, html]) {
    const setup = part.indexOf("/create-password?token=");
    const extension = part.indexOf(
      "https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi"
    );
    const help = part.indexOf("Полезные ссылки:");
    assert.ok(setup >= 0 && extension > setup && help > extension, "setup and extension remain ahead of useful links");
    assert.match(part, /Ссылка действует 24 часа/);
  }
  const expected = [
    ["Инструкция", "https://tourboard.online/start"],
    ["YouTube", "https://youtube.com/@tourboard"],
    ["RUTUBE", "https://rutube.ru/channel/84455901/"],
    ["Поддержка в Telegram", "https://t.me/tourboard"]
  ];
  let plainPrevious = plain.indexOf("Полезные ссылки:");
  let htmlPrevious = html.indexOf("Полезные ссылки:");
  for (const [label, url] of expected) {
    const plainPosition = plain.indexOf(`${label}: ${url}`);
    const htmlPosition = html.indexOf(`href="${url}"`);
    assert.ok(plainPosition > plainPrevious, `plain-text link: ${label}`);
    assert.ok(htmlPosition > htmlPrevious, `HTML link: ${label}`);
    assert.ok(html.slice(htmlPosition, html.indexOf("</a>", htmlPosition)).endsWith(`>${label}`));
    plainPrevious = plainPosition;
    htmlPrevious = htmlPosition;
  }
}

module.exports = { assertAccountSetupUsefulLinks };
