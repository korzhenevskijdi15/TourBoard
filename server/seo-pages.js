"use strict";
const offerParts=require("./public/offer-content");
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const a=(url,label)=>'<a href="'+esc(url)+'">'+label+'</a>';
const p=s=>'<p>'+s+'</p>';
const sec=(h,b)=>'<section class="seo-content-section"><h2>'+h+'</h2>'+b+'</section>';
const ul=xs=>'<ul>'+xs.map(x=>'<li>'+x+'</li>').join("")+'</ul>';
const img=(src,alt)=>'<img src="'+esc(src)+'" alt="'+esc(alt)+'" loading="lazy">';
function home(){return '<section class="expressive-hero"><div class="expressive-hero-copy"><div class="eyebrow-pill">Платформа для туристических агентств</div><h1>Сервис для турагентства: создание подборок туров</h1><p class="expressive-lead">TourBoard помогает менеджерам собирать предложения с поддерживаемых туристических сайтов, оформлять подборки для клиентов, отправлять их одной ссылкой и отслеживать просмотры.</p><p><a class="button button-primary" href="/trial-request">Попробовать TourBoard</a> <a class="button button-soft" href="/examples">Посмотреть примеры</a></p></div><div class="hero-showcase">'+img("/images/getting-started/gl-screen.webp","Личный кабинет TourBoard — список подборок туров")+'</div></section>'+sec("Что такое TourBoard?",p("TourBoard — онлайн-сервис для туристических агентств и менеджеров по туризму. Он помогает подготовить наглядное предложение для туриста: собрать варианты отдыха, представить их в едином оформлении и передать клиенту ссылку на подборку."))+sec("Как сервис помогает турагентству?",'<div class="features-mini-grid"><article><h3>Собирайте предложения</h3>'+p("Добавляйте предложения с поддерживаемых туристических сайтов с помощью расширения TourBoard для Chrome.")+'</article><article><h3>Оформляйте подборки</h3>'+p("Объединяйте фотографии, цены и детали путешествия в подборке с оформлением вашей организации.")+'</article><article><h3>Отправляйте клиентам</h3>'+p("Делитесь подборкой по ссылке или электронной почте и получайте обратную связь.")+'</article><article><h3>Анализируйте просмотры</h3>'+p("Изучайте доступную статистику просмотров и взаимодействий с предложениями.")+'</article></div>')+sec("Для кого предназначен TourBoard?",p("Сервис предназначен для туристических агентств, индивидуальных турагентов и команд менеджеров, которым нужно регулярно подбирать варианты отдыха и представлять их клиентам в удобном виде."))+sec("Узнайте больше о возможностях",ul([a("/features","Возможности TourBoard для турагентств"),a("/start","Инструкция по работе с сервисом"),a("/examples","Примеры готовых подборок туров"),a("/tariffs","Тарифы и условия доступа"),a("/faq","Ответы на частые вопросы")]))+'<section class="expressive-bottom-cta"><div><h2>Создавайте подборки туров для своих клиентов</h2><p>Посмотрите возможности сервиса и выберите подходящий тариф.</p></div><a class="button button-primary" href="/trial-request">Получить тестовый доступ</a></section>'}
function features(){return `
<section class="features-hero">
 <div class="features-hero-copy">
  <div class="eyebrow-pill"><span class="eyebrow-dot"></span>Возможности TourBoard</div>
  <h1>Сервис для турагентств:<br><span class="hero-highlight">создание подборок туров</span></h1>
  <p class="expressive-lead">TourBoard — онлайн-программа для турагентств и менеджеров по туризму. Все инструменты турагента в одном кабинете: подбор туров, оформление подборок, отправка клиентам, статистика и обратная связь.</p>
  <div class="hero-actions"><a class="button button-primary button-expressive" href="/tariffs">Выбрать тариф</a><a class="button button-soft" href="/examples">Посмотреть примеры</a></div>
 </div>
 <div class="features-hero-showcase" aria-label="Три этапа работы в TourBoard">
  <div class="features-showcase-orbit"></div>
  <svg class="features-workflow-connectors" viewBox="0 0 640 440" preserveAspectRatio="none" aria-hidden="true">
   <path d="M118 105 C155 120 164 170 214 180 S330 205 366 245 S458 295 520 316" fill="none" stroke="#9b88df" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="4 8"/>
   <circle cx="118" cy="105" r="5" fill="#9b88df"/><circle cx="366" cy="245" r="5" fill="#9b88df"/><circle cx="520" cy="316" r="5" fill="#9b88df"/>
  </svg>
  <figure class="features-main-screen">
   <img src="/images/getting-started/premium.webp" alt="Оформленная подборка туров TourBoard для клиента" fetchpriority="high">
   <figcaption><span class="features-step-number">02</span><span><strong>Оформление подборки</strong><small>Готовое предложение для клиента</small></span></figcaption>
  </figure>
  <figure class="features-float-screen features-float-one">
   <img src="/images/getting-started/new-item-in-podbor.webp" alt="Добавление предложения через расширение TourBoard">
   <figcaption><span class="features-step-number">01</span><strong>Подбор тура</strong></figcaption>
  </figure>
  <figure class="features-float-screen features-float-three">
   <img src="/images/getting-started/analitika.webp" alt="Аналитика просмотров подборки в личном кабинете TourBoard">
   <figcaption><span class="features-step-number">03</span><strong>Аналитика</strong></figcaption>
  </figure>
 </div>
</section>
<section class="features-story">
 <article class="feature-story-card story-blue"><div class="story-copy"><span class="feature-index">01 / БЫСТРЫЙ СБОР</span><h2>Добавляйте предложения с туристических сайтов</h2><p>Расширение Chrome переносит предложения в подборку без ручного копирования. Сервис для подбора туров экономит менеджеру время на рутинные задачи.</p></div><div class="story-media">${img("/images/getting-started/new-item-in-podbor.webp","Расширение Chrome TourBoard")}</div></article>
 <article class="feature-story-card story-sand"><div class="story-copy"><span class="feature-index">02 / КРАСИВАЯ ПРЕЗЕНТАЦИЯ</span><h2>Подборки туров в стиле вашего агентства</h2><p>Добавьте информацию об организации, фотографии и детали поездки. Готовые шаблоны помогут красиво оформить предложение, а клиент увидит все варианты в одном месте и сможет оставить обратную связь.</p><a class="text-link" href="/examples">Примеры подборок →</a></div><div class="story-media">${img("/images/getting-started/premium.webp","Подборка TourBoard для клиента")}</div></article>
 <article class="feature-story-card story-lilac"><div class="story-copy"><span class="feature-index">03 / АНАЛИТИКА</span><h2>Анализируйте просмотры и интерес клиентов</h2><p>Смотрите статистику просмотров и переходов по подборке, чтобы понимать, какие предложения заинтересовали клиента. Так вы вовремя свяжетесь с туристом, уточните детали и, в случае необходимости, быстро подготовите альтернативные варианты отдыха.</p></div><div class="story-media">${img("/images/getting-started/analitika.webp","Раздел аналитики TourBoard")}</div></article>
 <article class="feature-story-card story-mint"><div class="story-copy"><span class="feature-index">04 / КОМАНДНАЯ РАБОТА</span><h2>Работайте над подборками всей командой</h2><p>Создавайте учётные записи сотрудников, настраивайте доступы и сохраняйте единый стиль агентства в общении с клиентами.</p></div><div class="story-media">${img("/images/getting-started/managers.webp","Управление менеджерами в TourBoard")}</div></article>
</section>
<section class="features-mini-grid">
 <div><span class="mini-icon">✉</span><h3>Отправка клиенту</h3><p>Делитесь подборкой по ссылке или электронной почте.</p></div>
 <div><span class="mini-icon">◈</span><h3>Настройки организации</h3><p>Добавьте логотип, контакты и приветственный текст компании.</p></div>
 <div><span class="mini-icon">▣</span><h3>Работа в браузере</h3><p>Личный кабинет доступен онлайн, ничего устанавливать не нужно.</p></div>
</section>
<section class="expressive-bottom-cta"><div><span class="section-kicker">TourBoard для вашего агентства</span><h2>Работайте с подборками туров быстро и удобно</h2><p>Посмотрите тарифы и выберите подходящий формат работы.</p></div><a class="button button-primary button-expressive" href="/tariffs">Выбрать тариф</a></section>`}

function start(){const steps=[["Настройте организацию","Заполните сведения об агентстве: название, логотип, контакты и приветственный текст."],["Установите расширение TourBoard для Chrome",'Установите '+a("https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi","расширение TourBoard в интернет-магазине Chrome")+'. Оно помогает добавлять предложения с поддерживаемых туристических сайтов.'],["Добавьте предложения в подборку","На поддерживаемом сайте используйте кнопку добавления предложения. Выбранные варианты появятся в расширении, откуда можно перейти к сохранению подборки."],["Сохраните подборку и выберите клиента","После добавления нужных вариантов сохраните подборку. Можно выбрать существующего клиента или создать нового."],["Оформите и отправьте подборку","Откройте подборку в личном кабинете, выберите доступный шаблон, при необходимости отредактируйте информацию и отправьте клиенту по ссылке или электронной почте."],["Изучите статистику","В разделе статистики подборки доступны показатели просмотров и взаимодействий. Состав показателей зависит от тарифа."]];return '<section class="page-hero guide-hero"><div class="eyebrow">Руководство пользователя</div><h1>Инструкция по созданию подборок туров</h1><p>Инструкция по подбору тура для клиента: настройка сервиса для турагентства, установка расширения Chrome, добавление предложений, создание и отправка подборки.</p></section><article class="guide-article">'+steps.map((s,i)=>'<section class="seo-guide-step"><h2>'+(i+1)+'. '+s[0]+'</h2><p>'+s[1]+'</p></section>').join("")+'</article>'+sec("Дополнительная информация",ul([a("/features","Возможности сервиса"),a("/examples","Примеры подборок туров"),a("/faq","Ответы на частые вопросы"),a("/tariffs","Тарифы TourBoard")]))}
function examples(){const xs=[["Отдых с лечением в Крыму","Пример подборки для туристов, которые рассматривают отдых с оздоровлением.","https://tourboard.online/c/4646d7b8bbc3","https://content.btpanel.ru/storage/uploads/2020/04/16/5e9882f16fd59--13.webp","Универсальный"],["Семейный отдых в Турции","Пример представления вариантов семейного отдыха в одной подборке.","https://tourboard.online/c/51d789376e90","https://static.tourvisor.ru/hotel_pics/verybig/4/orange-county-resort-90493500.jpg","Современный"],["Премиум-отдых на Сейшельских островах","Пример подборки для клиента, который выбирает премиальный отдых.","https://tourboard.online/c/b70a69e4a919","https://static.tourvisor.ru/hotel_pics/verybig/28/raffles-praslin-seychelles-2114303.jpg","Премиум"],["Навстречу океану: Мальдивы","Романтическое путешествие для двоих среди тропических островов и бирюзового океана.","https://tourboard.online/c/763df570292d","https://static.tourvisor.ru/hotel_pics/verybig/8/77413-76133800.jpg","Морской бриз"],["Деловая поездка в Москву","Подборка вариантов размещения для комфортной деловой поездки.","https://tourboard.online/c/e1ae83d8d28a","https://uploads2.stells.info/mEoS7udZh5yByFN95ANJSMwRZac=/952x600/jpg/0/37/0377941a14bf0ce81fd2df44ed9041d5.jpg","Строгий"],["Франция в деталях: очарование Иль-де-Франс","Подборка для знакомства с атмосферой и достопримечательностями региона Иль-де-Франс.","https://tourboard.online/c/82da065b25dc","https://i.travelapi.com/lodging/1000000/570000/562000/561983/f25ac848_z.jpg","Журнал"]];return '<section class="page-hero"><div class="eyebrow">Галерея TourBoard</div><h1>Примеры подборок туров</h1><p>Посмотрите, как выглядят готовые подборки в TourBoard: фотографии, цены и детали поездки на одной странице. Так вы можете показать варианты отдыха и отправить их туристам в один клик.</p></section><section class="example-grid">'+xs.map(x=>'<article class="example-card"><div class="example-art">'+img(x[3],x[0])+'</div><h2>'+x[0]+'</h2><p>'+x[1]+'</p><span class="tag">Шаблон «'+x[4]+'»</span><a class="button button-primary" href="'+x[2]+'" target="_blank" rel="noopener noreferrer">Открыть подборку</a></article>').join("")+'</section><section class="expressive-bottom-cta"><div><h2>Создайте собственную подборку в TourBoard</h2><p>Соберите варианты с поддерживаемых туристических сайтов, оформите их и отправьте клиенту одной ссылкой.</p></div><a class="button button-primary" href="/trial-request">Получить тестовый доступ</a></section>'}
const faq=[
 ["Общие вопросы",[
  ["Что такое TourBoard?","TourBoard — сервис для туристических агентств, который помогает создавать подборки туров, делиться ими с клиентами, анализировать взаимодействие и получать обратную связь."],
  ["Что такое подборка туров?","Подборка туров — это страница с несколькими вариантами отдыха: фотографиями, ценами и деталями поездки, оформленная в стиле вашего агентства. Клиент получает ссылку или письмо и видит все варианты в одном месте."],
  ["Кому подойдёт сервис TourBoard?","TourBoard предназначен для туристических агентств и менеджеров по туризму, которым нужно собирать предложения туров и удобно представлять их клиентам."],
  ["Является ли TourBoard системой бронирования или CRM?","Нет. TourBoard помогает собрать предложения, красиво оформить подборку, отправить её клиенту и увидеть его интерес. Когда клиент выбирает вариант, он оставляет заявку, а бронирование вы оформляете привычным для вас способом."],
  ["Нужно ли устанавливать программу?","TourBoard — это онлайн-сервис, вся работа с личным кабинетом ведётся через браузер. Для быстрого добавления предложений необходимо установить бесплатное расширение TourBoard для Chrome."]
 ]],
 ["Регистрация и начало работы",[
  ["Есть ли бесплатный пробный период?","Да, 7 дней бесплатно. На пробном периоде доступен полный функционал сервиса, количество пользователей ограничено пятью. Оставьте почту на странице тестового доступа, и мы отправим ссылку для создания пароля и входа в личный кабинет."],
  ["Как получить доступ после покупки тарифа?","Выберите тариф и период на странице тарифов, проверьте сумму в форме, выберите способ оплаты и оплатите. После оплаты на указанную почту придёт письмо со ссылкой для создания пароля. Войдите по почте и паролю: доступ откроется в рамках приобретённого тарифа."]
 ]],
 ["Создание и отправка подборок",[
  ["Как добавить предложение в подборку через расширение?","Откройте страницу тура на поддерживаемом сайте и нажмите кнопку добавления (+ В подборку). Предложение появится в расширении, где можно проверить собранные варианты и перейти к сохранению подборки. Пошаговая инструкция есть на странице «Инструкция»."],
  ["Обновляются ли цены и данные в подборке автоматически?","Нет. Данные предложения сохраняются на момент добавления. Цены и любые другие параметры можно отредактировать сразу в расширении или позже, когда подборка уже сформирована."],
  ["Можно ли изменить предложение после добавления в подборку?","Да. В расширении можно изменить название подборки, порядок предложений, все данные поездки, удалить лишние варианты или назначить скидку. В личном кабинете подборку можно дополнительно отредактировать до отправки клиенту."],
  ["Как привязать подборку к клиенту?","При сохранении подборки в расширении Chrome выберите существующего клиента или создайте нового."],
  ["Какие шаблоны оформления есть?","Универсальный, Строгий, Карточки с прокруткой, Современный, Морской бриз, Журнал и Премиум. Набор зависит от тарифа: 3 шаблона на «Старте», 6 на «Команде», 7 на «Агентстве». Как они выглядят, смотрите на странице примеров."],
  ["Нужна ли клиенту регистрация, чтобы открыть подборку?","Нет. Клиент просто открывает ссылку или письмо."],
  ["Как клиент оставляет заявку?","В подборке есть кнопка «Забронировать». Она открывает форму, где клиент ещё раз видит выбранный вариант, указывает имя, телефон или почту и отправляет заявку."],
  ["Куда приходят заявки клиентов?","На почту вашей организации. В письме указаны данные туриста, выбранный вариант и менеджер, который отправил подборку."],
  ["Что настроить в организации перед отправкой?","В настройках организации укажите название, логотип, контакты и приветственный текст. Они отображаются в подборках."]
 ]],
 ["Расширение Chrome",[
  ["Для чего нужно расширение?","Расширение обязательно для полноценной работы сервиса. Оно помогает добавлять предложения с поддерживаемых туристических сайтов в подборки TourBoard."],
  ["С каких сайтов можно добавлять предложения?","На данный момент расширение работает с сайтами: TourVisor, Островок, Дельфин, Алеан, Мультитур, Anex, Pegas, ТУИ и Coral Travel."],
  ["В каких браузерах работает расширение?","Расширение разрабатывалось для Google Chrome. Работа в Google Chrome и Яндекс Браузере проверена и подтверждена. В других браузерах работу мы не гарантируем."],
  ["Что умеет расширение TourBoard?","Расширение собирает предложения со страниц поддерживаемых сайтов, формирует из них подборку, позволяет менять название и порядок вариантов, редактировать цены и параметры, назначать скидки, удалять ненужные варианты. Текущая подборка хранится локально в браузере. После входа в личный кабинет TourBoard её можно отредактировать, сменить шаблон или отправить клиенту."],
  ["Нужна ли учётная запись, чтобы пользоваться расширением?","Чтобы сохранить подборку, нужно войти в личный кабинет TourBoard. Для этого нужна учётная запись."],
  ["Какие данные собирает расширение?","Расширение работает с персональными данными, данными авторизации и содержимым страниц. Данные не используются в целях, не связанных с работой расширения."],
  ["Где установить расширение?","Установить расширение можно из интернет-магазина Chrome."]
 ]],
 ["Тарифы и аналитика",[
  ["Сколько стоит TourBoard?","Стоимость начинается от 460 руб./мес. Доступны периоды оплаты 1, 3, 6 и 12 месяцев. Актуальные цены смотрите на странице тарифов."],
  ["Чем отличаются тарифы?","Количеством пользователей, числом шаблонов (3, 6 и 7) и уровнем аналитики: базовая на «Старте» и «Команде», расширенная на «Агентстве»."],
  ["Что входит в базовую и расширенную аналитику?","Базовая: просмотры подборки, переходы по ссылкам, отправленные и открытые письма, клики по контактам, статистика по каналам отправки и динамика просмотров и переходов за 30 дней. Расширенная добавляет клики «Забронировать», отслеживаемые ссылки и другие переходы, клики по отдельным предложениям, динамику просмотров и бронирований за 30 дней."],
  ["Сохраняется ли статистика при смене тарифа?","События аналитики сохраняются независимо от тарифа. Тариф лишь определяет доступность отображения отдельных показателей."]
 ]],
 ["Оплата и подписка",[
  ["Можно ли вернуть деньги?","Да. Напишите письменный запрос на info@tourboard.online."],
  ["Как сменить тариф?","Сменить тариф можно в личном кабинете, в разделе «Мой тариф». Если тариф понижается, то новый тариф начнёт действовать после окончания текущего. Если тариф повышается: стоимость пересчитывается (итоговая сумма будет меньше, чем при покупке нового тарифа с нуля), и новый тариф начинает действовать сразу."],
  ["Что будет, когда подписка закончится?","Вы сможете войти в аккаунт, но создавать новые и редактировать существующие подборки не получится. Уже отправленные подборки остаются доступны клиентам."],
  ["Есть ли ограничения на количество подборок?","Нет. Но если на подборку никто не заходил более 45 дней, она уходит в архив и ещё через 60 дней автоматически удаляется."],
  ["Можно ли сохранить подборку в PDF или убрать упоминание TourBoard в ссылке?","На данный момент нет."]
 ]]
];
function faqPage(){return '<section class="page-hero"><div class="eyebrow">Помощь и поддержка</div><h1>Вопросы о подборках туров и работе TourBoard</h1><p>Ответы на вопросы о том, что такое подборка туров, как составить туристическое предложение, использовать расширение Chrome, отправлять варианты клиентам и смотреть аналитику.</p></section><section class="faq-layout"><aside class="faq-categories"><h2>Категории</h2><nav id="faq-cats">'+faq.map(([cat],i)=>'<a class="category-button '+(i===0?'active':'')+'" href="#faq-category-'+i+'">'+esc(cat)+'</a>').join("")+'</nav></aside><div class="faq-answers">'+faq.map(([cat,items],i)=>'<section class="faq-group" id="faq-category-'+i+'"><h2>'+esc(cat)+'</h2>'+items.map(([q,v])=>'<details class="faq-item"><summary class="faq-question">'+esc(q)+'</summary><div class="faq-answer"><p>'+esc(v)+'</p></div></details>').join("")+'</section>').join("")+'</div></section>'+sec("Не нашли ответ?",p('Напишите нам: <a href="mailto:offers@tourboard.online">offers@tourboard.online</a>.'))}

function tariffs(tariffData=[]){
 const tariffs=Array.isArray(tariffData)?tariffData:[];
 const templateNames={detailed:"Универсальный",simple:"Строгий","cards-scroll":"Карточки с прокруткой",modern:"Современный",travel:"Морской бриз",journal:"Журнал",premium:"Премиум"};
 const families=[{key:"Старт",title:"Старт",description:"Для небольших агентств и тех, кто начинает работать с TourBoard.",popular:false},{key:"Команда",title:"Команда",description:"Для растущих агентств и совместной работы сотрудников.",popular:true},{key:"Агентство",title:"Агентство",description:"Для крупных команд с расширенными возможностями аналитики.",popular:false}];
 const money=value=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:0}).format(Number(value)||0)+" ₽";
 const helpTip=(title,body)=>'<details class="pricing-help"><summary aria-label="Подробнее: '+esc(title)+'">?</summary><div class="pricing-tooltip" role="tooltip"><button type="button" class="pricing-tooltip-close" aria-label="Закрыть подсказку">×</button><strong>'+esc(title)+'</strong>'+body+'</div></details>';
 const periods=[1,3,6,12].filter(period=>tariffs.some(t=>Number((t.periodPrices||{})[String(period)]||0)>0));
 const selected=periods.includes(1)?1:(periods[0]||1);
 const periodButtons=[1,3,6,12].map((period,index)=>'<button type="button" data-period="'+period+'" class="'+(period===selected?'active':'')+'"'+(periods.includes(period)?'':' hidden')+'>'+period+' мес.</button>').join("");
 const cards=families.map(f=>{
  const items=tariffs.filter(t=>String(t.name||"").trim().toLocaleLowerCase("ru").startsWith(f.key.toLocaleLowerCase("ru")));
  if(!items.length)return "";
  const sample=items[0],chosen=items[0],prices=chosen.periodPrices||{},price=Number(prices[String(selected)]||0),availablePeriods=[1,3,6,12].filter(period=>Number(prices[String(period)]||0)>0),canOrder=price>0&&availablePeriods.includes(selected);
  const variants=items.map((item,index)=>{
   const variantPrice=Number((item.periodPrices||{})[String(selected)]||0),active=index===0;
   return '<button type="button" class="price-variant '+(active?'selected':'')+'" data-family="'+esc(f.key)+'" data-tariff-id="'+esc(String(item.id))+'" aria-pressed="'+active+'"><span class="price-variant-info"><strong>'+esc(item.name)+'</strong><span>До '+Number(item.userLimit||0)+' пользователей</span></span><span class="price-variant-cost"><strong>'+(variantPrice>0?money(variantPrice):'—')+'</strong><span>/ '+selected+' мес.</span></span></button>';
  }).join("");
  const analytics=sample.analyticsLevel==="advanced"?'Расширенная аналитика':'Базовая аналитика';
  const analyticsDetails=sample.analyticsLevel==="advanced"?'<p>Просмотры подборки, переходы по ссылкам, клики «Забронировать», отправленные и открытые письма, клики по контактам, количество отслеживаемых ссылок и другие переходы.</p><p>Также доступны статистика по каналам отправки, клики по отдельным предложениям и динамика просмотров и бронирований за последние 30 дней.</p>':'<p>Просмотры подборки, переходы по ссылкам, отправленные и открытые письма, клики по контактам.</p><p>Также доступны статистика по каналам отправки и динамика просмотров и переходов за последние 30 дней. Показатели бронирований и статистика по отдельным предложениям в базовый уровень не входят.</p>';
  const templateDetails=Array.isArray(sample.availableTemplates)&&sample.availableTemplates.length?'<ul>'+sample.availableTemplates.map(key=>templateNames[key]).filter(Boolean).map(name=>'<li>'+esc(name)+'</li>').join("")+'</ul>':'<p>Для этого тарифа шаблоны пока не выбраны.</p>';
  return '<article class="price-card family-card '+(f.popular?'featured':'')+'"><h2>'+f.title+'</h2><p class="family-description">'+f.description+'</p><ul class="price-list"><li class="pricing-feature"><span>'+analytics+'</span>'+helpTip("Что входит в аналитику",analyticsDetails)+'</li><li class="pricing-feature"><span>'+(Array.isArray(sample.availableTemplates)?sample.availableTemplates.length+" доступных шаблонов":"Шаблоны подборок")+'</span>'+helpTip("Доступные шаблоны",templateDetails)+'</li></ul><div class="price-variants">'+variants+'</div><a class="button button-primary family-select '+(canOrder?'':'disabled')+'" '+(canOrder?'href="/tariff-request?tariffId='+encodeURIComponent(chosen.id)+'&periodMonths='+selected+'"':'aria-disabled="true"')+'>Выбрать тариф</a></article>';
 }).join("")||'<div class="empty-state"><h2>Подберём тариф для вашей команды</h2><p>Сейчас на сайте нет опубликованных тарифов. Напишите нам, чтобы узнать о доступных вариантах, возможностях сервиса и условиях подключения.</p><a class="button button-primary" href="mailto:info@tourboard.online">Уточнить условия →</a></div>';
 return '<section class="page-hero pricing-intro"><div><div class="eyebrow">Тарифы TourBoard</div><h1>Выберите подходящий тариф</h1><p>Три линейки для агентств разного масштаба. В каждой — два варианта по количеству пользователей.</p></div><div class="period-switch" role="group" aria-label="Период тарифа">'+periodButtons+'</div></section><section class="pricing-grid pricing-families" id="pricing-grid">'+cards+'</section><p class="muted" style="text-align:center;margin:25px 0 70px">Доступные периоды и стоимость зависят от выбранного тарифа.</p><section class="trial-offer-band"><div><span class="section-kicker">Попробуйте TourBoard</span><h2>7 дней бесплатно на тарифе «Агентство»</h2><p>Оставьте почту — отправим ссылку для создания пароля и входа в личный кабинет.</p></div><a class="button button-primary button-expressive" href="/trial-request">Получить тестовый доступ</a></section>';
}
function offer(){return '<section class="page-hero"><div class="eyebrow">Документы TourBoard</div><h1>Публичная оферта на предоставление доступа к сервису TourBoard</h1><p>Условия предоставления доступа к онлайн-сервису для туристических агентств, юридических лиц и индивидуальных предпринимателей.</p></section>'+sec("О чём этот документ?",p("Публичная оферта определяет условия заключения договора на предоставление доступа к TourBoard, порядок использования сервиса, права и обязанности сторон, условия оплаты и ограничения ответственности."))+sec("Что регулирует оферта?",ul(["Предоставление доступа к функциям TourBoard в соответствии с выбранным тарифом","Создание и использование учётных записей организации и сотрудников","Порядок оплаты и срок доступа к сервису","Обработка информации и персональных данных","Права, обязанности и ответственность сторон"]))+p('Полный текст документа доступен на этой странице при включённом JavaScript. Для связи: <a href="mailto:info@tourboard.online">info@tourboard.online</a>.')}
function offerPage(){return '<section class="page-hero"><div class="eyebrow">Документы TourBoard</div><h1>Публичная оферта</h1><p>Договор на предоставление доступа к сервису TourBoard для юридических лиц и индивидуальных предпринимателей.</p></section><article class="content-card" style="max-width:980px;margin:0 auto 72px;padding:clamp(22px,4vw,48px);line-height:1.8"><h2 style="margin-top:0">о заключении договора на предоставление доступа к сервису TourBoard</h2><p><strong>Редакция от 4 декабря 2026 года</strong></p><p>Индивидуальный предприниматель Корженевский Дмитрий Александрович, ИНН 910608685454, ОГРНИП 326910000091015, именуемый в дальнейшем <strong>«Исполнитель»</strong>, предлагает юридическим лицам и индивидуальным предпринимателям, именуемым в дальнейшем <strong>«Заказчик»</strong>, заключить договор на условиях настоящей публичной оферты.</p><p>Настоящий документ является публичной офертой в соответствии со статьёй 437 Гражданского кодекса Российской Федерации. Акцепт оферты означает полное и безоговорочное принятие её условий.</p>'+offerParts.map(([h,ps])=>'<section style="margin-top:28px"><h2 style="font-size:22px;margin:0 0 12px">'+esc(h)+'</h2>'+ps.map(x=>'<p style="margin:9px 0">'+esc(x)+'</p>').join('')+'</section>').join('')+'<hr style="margin:30px 0;border:0;border-top:1px solid #e8edf4"><p><strong>Дата редакции: 4 декабря 2026 года.</strong></p></article>'}
function getPublicStructuredData(path,meta,pageData={}){
 const baseUrl="https://tourboard.online";
 const organizationId=baseUrl+"/#organization";
 const websiteId=baseUrl+"/#website";
 const softwareId=baseUrl+"/#software";
 const pageId=baseUrl+path+"#webpage";
 const graph=[
  {"@type":"Organization","@id":organizationId,name:"TourBoard",url:baseUrl+"/",logo:{"@type":"ImageObject","url":baseUrl+"/logo/tourboard-logo.png"}},
  {"@type":"WebSite","@id":websiteId,url:baseUrl+"/",name:"TourBoard",inLanguage:"ru-RU",publisher:{"@id":organizationId}}
 ];
 const page={"@type":"WebPage","@id":pageId,url:baseUrl+path,name:meta.title,description:meta.description,inLanguage:"ru-RU",isPartOf:{"@id":websiteId},publisher:{"@id":organizationId}};
 if(path==="/"||path==="/features"){
  graph.push({"@type":"SoftwareApplication","@id":softwareId,name:"TourBoard",applicationCategory:"BusinessApplication",operatingSystem:"Web browser",url:baseUrl+"/",description:"Онлайн-сервис для туристических агентств: сбор предложений с поддерживаемых туристических сайтов, оформление подборок для клиентов, отправка по ссылке или электронной почте и аналитика просмотров.",provider:{"@id":organizationId}});
  page.about={"@id":softwareId};
  if(path==="/")page.mainEntity={"@id":softwareId};
 }
 if(path==="/start"){
  page["@type"]="WebPage";
  page.mainEntity={"@type":"HowTo","name":"Инструкция по созданию подборок туров в TourBoard","description":"Пошаговая инструкция: настройка организации, установка расширения Chrome, добавление предложений, сохранение подборки, отправка клиенту и просмотр статистики.","inLanguage":"ru-RU","step":[
   {"@type":"HowToStep","position":1,"name":"Настройте организацию","text":"Заполните сведения об агентстве: название, логотип, контакты и приветственный текст."},
   {"@type":"HowToStep","position":2,"name":"Установите расширение TourBoard для Chrome","text":"Установите расширение TourBoard из интернет-магазина Chrome. Оно помогает добавлять предложения с поддерживаемых туристических сайтов.","url":"https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi"},
   {"@type":"HowToStep","position":3,"name":"Добавьте предложения в подборку","text":"На поддерживаемом сайте используйте кнопку добавления предложения. Выбранные варианты появятся в расширении, откуда можно перейти к сохранению подборки."},
   {"@type":"HowToStep","position":4,"name":"Сохраните подборку и выберите клиента","text":"После добавления нужных вариантов сохраните подборку. Можно выбрать существующего клиента или создать нового."},
   {"@type":"HowToStep","position":5,"name":"Оформите и отправьте подборку","text":"Откройте подборку в личном кабинете, выберите доступный шаблон, при необходимости отредактируйте информацию и отправьте клиенту по ссылке или электронной почте."},
   {"@type":"HowToStep","position":6,"name":"Изучите статистику","text":"В разделе статистики подборки доступны показатели просмотров и взаимодействий. Состав показателей зависит от тарифа."}
  ]};
 }
 if(path==="/faq"){
  page["@type"]="FAQPage";
  page.mainEntity=faq.flatMap(([category,items])=>items.map(([question,answer])=>({"@type":"Question",name:question,acceptedAnswer:{"@type":"Answer",text:answer}})));
 }
 if(path==="/tariffs"){
  const tariffs=Array.isArray(pageData.tariffs)?pageData.tariffs:[];
  const families=["Старт","Команда","Агентство"];
  const catalog={"@type":"OfferCatalog","name":"Тарифы TourBoard","itemListElement":families.map(family=>({"@type":"OfferCatalog",name:"Тарифы линейки «"+family+"»",itemListElement:tariffs.filter(t=>String(t.name||"").trim().toLocaleLowerCase("ru").startsWith(family.toLocaleLowerCase("ru"))).flatMap(t=>[1,3,6,12].map(period=>({period,price:Number((t.periodPrices||{})[String(period)]||0)})).filter(x=>Number.isFinite(x.price)&&x.price>0).map(x=>({"@type":"Offer",name:String(t.name||"Тариф TourBoard")+" — "+x.period+" мес.",description:"Доступ до "+Number(t.userLimit||0)+" пользователей; "+x.period+" мес.",price:x.price,priceCurrency:"RUB",url:baseUrl+"/tariff-request?tariffId="+encodeURIComponent(String(t.id))+"&periodMonths="+x.period,availability:"https://schema.org/InStock",seller:{"@id":organizationId}})))})).filter(group=>group.itemListElement.length>0)};
  if(catalog.itemListElement.length)page.mainEntity=catalog;
 }
 graph.push(page);
 return {"@context":"https://schema.org","@graph":graph};
}
function renderPublicSeoContent(path,options={}){switch(path){case "/":return home();case "/features":return features();case "/start":return start();case "/examples":return examples();case "/faq":return faqPage();case "/tariffs":return tariffs(options.tariffs||[]);case "/offer":return offerPage();default:return "";}}
module.exports={renderPublicSeoContent,getPublicStructuredData};
