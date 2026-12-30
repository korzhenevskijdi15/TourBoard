"use strict";

// HTTP-помощники: JSON-ответы, CORS, HTML-страницы с SEO-разметкой, разбор тела запроса и cookie.
// Перенесено из server.js без изменений логики.

const fs = require("fs");
const path = require("path");
const { allowedOrigin } = require("../csrf");
const { getPublicStructuredData, renderPublicSeoContent } = require("../seo-pages");
const { runtime } = require("./runtime");
const { PUBLIC_URL, SERVER_DIR } = require("./config");
const { applyCollectionPreview } = require("./collection-preview");
const { applyExampleSeo } = require("./example-seo");

function send(res, status, obj, headers = {}) {
  runtime.pendingDbWrite
    .then(() => {
      if (res.writableEnded) return;
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...headers
      });
      res.end(JSON.stringify(obj));
    })
    .catch((error) => {
      console.error("PostgreSQL persistence error:", error.message);
      if (!res.writableEnded) {
        res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ error: "Не удалось сохранить данные в PostgreSQL" }));
      }
    });
}
function applyCors(req, res) {
  const origin = req.headers.origin || "";
  if (allowedOrigin(origin, { publicUrl: PUBLIC_URL, allowLocalhost: process.env.NODE_ENV !== "production" })) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Tour-Selection");
    res.setHeader("Vary", "Origin");
  }
}
// Защитные заголовки для всех ответов: только HTTPS, запрет встраивать страницы в чужие сайты
// (защита от clickjacking), запрет угадывания типа файла, без полного адреса в Referer на чужие сайты.
const SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
  "X-Frame-Options": "SAMEORIGIN",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin"
};
function applySecurityHeaders(res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
}
const publicPageMeta = {
  "/": {
    title: "TourBoard — подборки туров для туристических агентств",
    description:
      "Создавайте красивые подборки туров, оформляйте предложения для туристов, отправляйте клиентам в один клик, отслеживайте просмотры и ведите заявки во встроенной CRM."
  },
  "/features": {
    title: "Возможности TourBoard — сервис для турагентств",
    description:
      "Сервис для турагентств и менеджеров по туризму: создание подборок с помощью расширения Chrome, оформление предложений, отправка клиентам, аналитика, обратная связь и CRM для ведения заявок."
  },
  "/extension": {
    title: "Расширение Chrome для турагентов — TourBoard",
    description:
      "Установите расширение TourBoard для Chrome: добавляйте предложения с туристических сайтов в подборки туров, редактируйте цены и условия, сохраняйте и отправляйте клиентам."
  },
  "/tariffs": {
    title: "Тарифы и подписка на сервис TourBoard для турагентства",
    description:
      "Сравните тарифы TourBoard для туристических агентств: лимиты пользователей, шаблоны подборок, аналитика и доступные периоды оплаты."
  },
  "/start": {
    title: "Инструкция по созданию подборок туров — TourBoard",
    description:
      "Пошаговая инструкция для турагента: настройка организации, установка расширения Chrome, добавление предложений, создание и отправка подборки клиенту."
  },
  "/examples": {
    title: "Красивые подборки туров для клиентов — примеры | TourBoard",
    description:
      "Посмотрите примеры туристических предложений и подборок туров. Узнайте, как оформить варианты отдыха и отправить клиенту готовую подборку."
  },
  "/faq": {
    title: "Вопросы о создании подборок туров и работе TourBoard",
    description:
      "Ответы на вопросы турагентов о создании подборок, расширении Chrome, отправке предложений клиентам, CRM, тарифах и аналитике."
  },
  "/offer": {
    title: "Публичная оферта — TourBoard",
    description:
      "Публичная оферта TourBoard: условия предоставления доступа к сервису для туристических агентств и организаций."
  },
  "/crm-dlya-turagentstva": {
    title: "CRM для турагентства: сделки, оплаты и напоминания — TourBoard",
    description:
      "CRM для турагентства, которая заполняется сама: сделка создаётся при сохранении подборки туров, заявки «Забронировать» попадают в CRM, а менеджер получает задачи, напоминания об оплатах и отчёты."
  },
  "/privacy": {
    title: "Политика обработки персональных данных — TourBoard",
    description: "Политика обработки персональных данных пользователей сервиса TourBoard."
  },
  "/payment-terms": {
    title: "Условия оплаты и возврата — TourBoard",
    description: "Условия оплаты подписки на TourBoard, порядок расчётов, отмены и возврата денежных средств."
  }
};
function sendPage(res, file, routePath = null, pageData = {}) {
  fs.readFile(path.join(SERVER_DIR, "public", file), (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const meta = Object.hasOwn(publicPageMeta, routePath) ? publicPageMeta[routePath] : null;
    if (meta) {
      let html = data.toString("utf8");
      const safe = (value) =>
        String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      html = html.replace(/<title>[^<]*<\/title>/i, "<title>" + safe(meta.title) + "</title>");
      const canonical = '<link rel="canonical" href="https://tourboard.online' + routePath + '">';
      // Attributes may be split across lines in the page source, so the tags are matched by \s+.
      const canonicalTag = /<link\s+rel="canonical"[^>]*>/i,
        descriptionTag = /<meta\s+name="description"[^>]*>/i;
      if (canonicalTag.test(html)) html = html.replace(canonicalTag, canonical);
      else html = html.replace("</head>", canonical + "\n</head>");
      const description = '<meta name="description" content="' + safe(meta.description) + '">';
      if (descriptionTag.test(html)) html = html.replace(descriptionTag, description);
      else html = html.replace("</head>", description + "\n</head>");
      const tags = [
        ["property", "og:description", meta.description],
        ["property", "og:title", meta.title],
        ["property", "og:url", "https://tourboard.online" + routePath],
        ["property", "og:type", "website"],
        ["name", "twitter:card", "summary_large_image"],
        ["name", "twitter:title", meta.title],
        ["name", "twitter:description", meta.description]
      ];
      for (const [attr, key, value] of tags) {
        const tag = "<meta " + attr + '="' + key + '" content="' + safe(value) + '">';
        let replaced = false;
        html = html.replace(/<meta\s+([^>]+)>/gi, (whole, attrs) => {
          const found = attrs.match(/\b(property|name)=["']([^"']+)["']/i);
          if (found && found[1].toLowerCase() === attr && found[2] === key) {
            replaced = true;
            return tag;
          }
          return whole;
        });
        if (!replaced) html = html.replace("</head>", tag + "\n</head>");
      }
      if (routePath === "/extension") {
        html = html.replace("</head>", '<link rel="stylesheet" href="/extension-page.css">\n</head>');
      }
      const structuredData = getPublicStructuredData(routePath, meta, pageData);
      if (structuredData) {
        const jsonLd = JSON.stringify(structuredData).replace(/</g, "\\u003c");
        html = html.replace("</head>", '<script type="application/ld+json">' + jsonLd + "</script>\n</head>");
      }
      const seoContent = renderPublicSeoContent(routePath, pageData);
      if (seoContent)
        html = html.replace(
          /(<main\b[^>]*id="site-content"[^>]*>)[\s\S]*?(<\/main>)/i,
          (match, open, close) =>
            open.replace(/>$/, routePath === "/tariffs" ? ">" : ' data-server-rendered="true">') + seoContent + close
        );
      data = Buffer.from(html, "utf8");
    } else if (file === "client.html" && pageData.collectionPreview) {
      let html = applyCollectionPreview(data.toString("utf8"), pageData.collectionPreview);
      if (pageData.exampleSeo) html = applyExampleSeo(html, pageData.exampleSeo);
      data = Buffer.from(html, "utf8");
    }
    // Fail closed on every HTML page not explicitly designated as public SEO content.
    // Preserve the template's own title and social link-card metadata.
    const indexable = !!meta || (file === "client.html" && !!pageData.collectionPreview && !!pageData.exampleSeo);
    if (!indexable) {
      let html = data.toString("utf8");
      const robotsTag = /<meta\s+name="robots"[^>]*>/i;
      if (!robotsTag.test(html))
        html = html.replace(/<\/head>/i, '<meta name="robots" content="noindex,nofollow">\n</head>');
      data = Buffer.from(html, "utf8");
    }
    res.writeHead(pageData.status || 200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      ...(!indexable ? { "X-Robots-Tag": "noindex, nofollow" } : {})
    });
    res.end(data);
  });
}
function body(req) {
  return new Promise((resolve, reject) => {
    let b = "",
      tooLarge = false;
    req.on("data", (c) => {
      if (tooLarge) return;
      b += c;
      if (b.length > 10e6) {
        // Дальше тело не копится в памяти: остаток запроса читается вхолостую.
        tooLarge = true;
        b = "";
        reject(new Error("payload too large"));
      }
    });
    req.on("end", () => {
      if (tooLarge) return;
      try {
        resolve(JSON.parse(b || "{}"));
      } catch {
        reject(new Error("invalid JSON"));
      }
    });
  });
}
function cookie(req, name) {
  const raw = req.headers.cookie || "";
  const m = raw.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : "";
}

module.exports = { send, applyCors, applySecurityHeaders, publicPageMeta, sendPage, body, cookie };
