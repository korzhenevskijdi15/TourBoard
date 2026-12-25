"use strict";

const { emailLayout, paragraph, button, noteBox, link, strong, fine } = require("./email-layout");
const { PUBLIC_URL } = require("./services/config");

const NO_LOGIN = "trial_activation_no_login";
const NO_COLLECTION = "trial_activation_no_collection";
const SUBJECTS = {
  [NO_LOGIN]: "Ваш пробный доступ к TourBoard готов",
  [NO_COLLECTION]: "Создайте первую подборку в TourBoard"
};
const EXTENSION_URL = "https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi";
const SUPPORT = "info@tourboard.online";

function steps(items) {
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:separate">' +
    items
      .map(
        ([number, head, description], index) =>
          '<tr><td valign="top" width="38" style="padding:' +
          (index === 0 ? "0" : "14px") +
          ' 10px 0 0"><span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;border-radius:99px;background:#f3f0fc;color:#4b2fb5;font-size:14px;font-weight:600">' +
          number +
          '</span></td><td valign="top" style="padding:' +
          (index === 0 ? "1px" : "15px") +
          ' 0 0;line-height:1.55">' +
          paragraph(strong(head), { size: 15, margin: "0 0 3px" }) +
          paragraph(description, { size: 14, margin: "0" }) +
          "</td></tr>"
      )
      .join("") +
    "</table>"
  );
}

function trialActivationEmail(type, { setupToken = null, optOutToken, publicUrl = PUBLIC_URL }) {
  if (!Object.hasOwn(SUBJECTS, type) || !optOutToken) throw Error("Invalid trial activation email");
  const isFirst = type === NO_LOGIN;
  const actionUrl = setupToken
    ? publicUrl + "/create-password?token=" + encodeURIComponent(setupToken)
    : publicUrl + (isFirst ? "/login" : "/cabinet");
  const actionText = setupToken
    ? isFirst
      ? "Создать пароль"
      : "Создать пароль и начать"
    : isFirst
      ? "Войти в личный кабинет"
      : "Открыть личный кабинет";
  // A fragment is not transmitted to web servers or logs on merely opening the page.
  // The actual opt-out requires pressing its confirmation button.
  const optOutUrl = publicUrl + "/trial-reminders/stop#" + encodeURIComponent(optOutToken);
  const help = link(SUPPORT, "mailto:" + SUPPORT);
  const optOut = fine(link("Отключить такие напоминания", optOutUrl));
  const helpIntro = setupToken
    ? "Если пароль уже создан, " + link("войдите в личный кабинет", publicUrl + "/login") + ". "
    : "";
  const firstIntro = setupToken
    ? "Ваш пробный период уже активирован. Осталось создать пароль, чтобы войти в личный кабинет."
    : "Ваш пробный период уже активирован. Войдите в личный кабинет, чтобы начать работу.";
  const secondIntro =
    "Попробуйте TourBoard на учебном примере или реальном запросе клиента. Вместо отдельных скриншотов и ссылок соберите несколько вариантов в одну страницу.";
  const stepItems = [
    [
      1,
      "Откройте предложение тура",
      "Если расширение ещё не установлено, " + link("установите его для Chrome", EXTENSION_URL) + "."
    ],
    [2, "Добавьте варианты", "Нажмите «В подборку» рядом с предложением на поддерживаемом сайте."],
    [3, "Сохраните подборку", "Выберите клиента и получите готовую ссылку, которой можно поделиться."]
  ];
  const body = isFirst
    ? paragraph(firstIntro) +
      button(actionText, actionUrl) +
      paragraph(
        "В кабинете вы сможете создать свою первую подборку туров и посмотреть, как она выглядит для клиента."
      ) +
      noteBox(
        paragraph(strong("Нужна помощь со входом?"), { size: 15, margin: "0 0 6px" }) +
          paragraph(helpIntro + "Если возникли вопросы, напишите нам: " + help + ".", { size: 15, margin: "0" })
      )
    : paragraph(secondIntro) +
      noteBox(steps(stepItems)) +
      button(actionText, actionUrl) +
      paragraph("С телефона можно создать подборку вручную в редакторе.", { size: 14, margin: "0 0 12px" }) +
      fine("Если что-то не получается, напишите нам: " + help + ".");
  const html = emailLayout({
    title: isFirst ? "Давайте начнём работу" : "Первая подборка для клиента",
    preheader: isFirst
      ? setupToken
        ? "Создайте пароль и откройте личный кабинет."
        : "Войдите в личный кабинет."
      : "Добавьте варианты тура, сохраните и получите ссылку.",
    chipText: isFirst ? "Пробный доступ активен" : "Пробный доступ",
    chipKind: isFirst ? "green" : "purple",
    footerNote: "Вы получили это письмо, потому что запросили пробный доступ к TourBoard.",
    body: body + optOut
  });
  const text = [
    SUBJECTS[type],
    isFirst ? firstIntro : secondIntro,
    ...(isFirst
      ? []
      : [
          "1. Откройте предложение тура. Если расширение ещё не установлено: " + EXTENSION_URL,
          "2. Нажмите «В подборку» рядом с предложением на поддерживаемом сайте.",
          "3. Выберите клиента, сохраните подборку и получите ссылку.",
          "С телефона можно создать подборку вручную в редакторе."
        ]),
    actionText + ": " + actionUrl,
    ...(isFirst && setupToken ? ["Если пароль уже создан: " + publicUrl + "/login"] : []),
    "Нужна помощь? " + SUPPORT,
    "Отключить такие напоминания: " + optOutUrl
  ].join("\n\n");
  return { subject: SUBJECTS[type], html, text };
}

module.exports = { NO_LOGIN, NO_COLLECTION, SUBJECTS, trialActivationEmail };
