"use strict";

// Вход, выход, первичная настройка, восстановление пароля, создание пароля по ссылке и смена логина и пароля.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");
const { hashAccountSetupToken } = require("../order-provisioning");
const { organizationAccessState } = require("../subscription-access");
const { onboardingRoute } = require("../services/first-run-onboarding");

const { NOT_HANDLED } = require("./not-handled");
const { clientIp, createRateLimiter } = require("../services/rate-limit");

// Защита от подбора пароля: неудачные попытки входа считаются по IP и по логину.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginFailuresByIp = createRateLimiter({ windowMs: LOGIN_WINDOW_MS, max: 30 });
const loginFailuresByUsername = createRateLimiter({ windowMs: LOGIN_WINDOW_MS, max: 10 });
// Хеш для несуществующего логина: проверка пароля занимает столько же времени, и по задержке ответа
// нельзя понять, есть ли такой пользователь.
// Второй фактор для Создателя: после верного пароля на его почту уходит одноразовый код, и сессия
// выдаётся только после ввода кода. Аварийно выключается CREATOR_LOGIN_CODE=off в server/.env
// (например, если почтовый сервер недоступен).
const LOGIN_CODE_TTL_MS = 10 * 60 * 1000;
const LOGIN_CODE_ATTEMPTS = 5;
const loginChallenges = new Map();
function creatorLoginCodeEnabled() {
  return String(process.env.CREATOR_LOGIN_CODE || "on").toLowerCase() !== "off";
}
function hashLoginCode(code) {
  return crypto.createHash("sha256").update(String(code)).digest("hex");
}
function loginCodeEmail(user) {
  const candidates = [user.username, user.settings?.email];
  return (
    candidates
      .map((value) =>
        String(value || "")
          .trim()
          .toLowerCase()
      )
      .find((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) || ""
  );
}
function cleanupLoginChallenges(now = Date.now()) {
  for (const [key, value] of loginChallenges) if (value.expiresAt <= now) loginChallenges.delete(key);
}
const MISSING_USER_HASH = "scrypt$00000000000000000000000000000000$" + "0".repeat(128);
const { emailLayout, paragraph, highlight, COLORS, escapeHtml } = require("../email-layout");

function createAuthRoutes(context) {
  return async function handleAuthRoute(req, res, u, db) {
    const {
      PASSWORD_RESET_CODE_TTL,
      PASSWORD_RESET_TOKEN_TTL,
      body,
      cleanupPasswordResets,
      clearSession,
      currentUser,
      defaultOrganization,
      mailFrom,
      migrateLegacy,
      passwordHash,
      passwordResetCodes,
      passwordResetRequests,
      passwordResetTokens,
      passwordValid,
      passwordVerify,
      personalKeys,
      pgStore,
      read,
      requireUser,
      resetEmailFor,
      resetMailTransport,
      safeUser,
      send,
      sessions,
      setSession,
      validateUsername,
      write
    } = context;
    if (u.pathname === "/api/auth/onboarding" && ["GET", "POST"].includes(req.method))
      return onboardingRoute(req, res, db, context);
    if (req.method === "GET" && u.pathname === "/api/auth/status")
      return send(res, 200, {
        setupRequired:
          !Object.values(db.users || {}).some((x) => x.role === "admin") &&
          !Object.values(db.users || {}).some((x) => x.role === "creator")
      });
    if (req.method === "POST" && u.pathname === "/api/auth/setup") {
      try {
        const input = await body(req);
        if (Object.values(db.users || {}).some((x) => x.role === "admin"))
          return send(res, 409, { error: "Администратор уже создан. Войдите в систему." });
        if (Object.values(db.users || {}).some((x) => x.role === "creator"))
          return send(res, 403, {
            error: "Первого администратора создаёт пользователь «Создатель». Войдите под его учётной записью."
          });
        if (!validateUsername(input.username))
          return send(res, 400, { error: "Логин: 3–40 символов или корректный Email" });
        if (!passwordValid(input.password))
          return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
        db.users = db.users || {};
        const id = "admin";
        const user = {
          id,
          username: input.username.toLowerCase(),
          passwordHash: await passwordHash(input.password),
          role: "admin",
          managerId: null,
          adminId: null,
          organizationId: id,
          name: String(input.name || "Администратор")
            .trim()
            .slice(0, 150),
          settings: {
            ...Object.fromEntries(personalKeys.map((k) => [k, db.settings?.[k] ?? defaultOrganization[k] ?? ""])),
            name: String(input.name || db.settings?.name || "").trim()
          },
          createdAt: new Date().toISOString()
        };
        if (Object.values(db.users).some((x) => x.username === user.username))
          return send(res, 409, { error: "Такой логин уже существует" });
        db.users[id] = user;
        migrateLegacy(db, id);
        write(db);
        setSession(res, user);
        return send(res, 201, { user: safeUser(user) });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/auth/password-reset/request") {
      try {
        cleanupPasswordResets();
        const input = await body(req),
          username = String(input.username || "")
            .trim()
            .toLowerCase(),
          email = String(input.email || "")
            .trim()
            .toLowerCase();
        if (!validateUsername(username) || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          return send(res, 200, {
            ok: true,
            message: "Если данные совпадают с настройками учётной записи, код отправлен на указанную почту."
          });
        const ip = clientIp(req),
          requestKey = ip + ":" + username;
        if ((passwordResetRequests.get(requestKey) || 0) > Date.now())
          return send(res, 429, { error: "Повторно запросить код можно через минуту." });
        passwordResetRequests.set(requestKey, Date.now() + 60 * 1000);
        const user = Object.values(db.users || {}).find((x) => x.username === username && !x.disabled),
          storedEmail = user ? resetEmailFor(db, user) : "";
        if (user && storedEmail && storedEmail === email) {
          const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0"),
            key = user.id;
          const resetRecord = {
            codeHash: crypto.createHash("sha256").update(code).digest("hex"),
            expiresAt: Date.now() + PASSWORD_RESET_CODE_TTL,
            attempts: 0
          };
          passwordResetCodes.set(key, resetRecord);
          setTimeout(() => {
            if (passwordResetCodes.get(key) === resetRecord) passwordResetCodes.delete(key);
          }, PASSWORD_RESET_CODE_TTL);
          for (const [token, value] of passwordResetTokens)
            if (value.userId === user.id) passwordResetTokens.delete(token);
          const transport = resetMailTransport("info"),
            from = mailFrom("info");
          const html = emailLayout({
            title: "Восстановление пароля TourBoard",
            preheader: "Код для восстановления пароля действует 3 минуты.",
            body:
              paragraph("Код для восстановления пароля:") +
              highlight({ value: code, tonal: true, code: true }) +
              paragraph(
                "Код действует 3 минуты. Если вы не запрашивали восстановление пароля, просто проигнорируйте это письмо.",
                { size: 15, color: COLORS.muted, margin: "0" }
              )
          });
          await transport.sendMail({
            from,
            to: storedEmail,
            subject: "Код восстановления пароля TourBoard",
            html,
            text: "Код восстановления пароля TourBoard: " + code + "\nКод действует 3 минуты."
          });
        }
        return send(res, 200, {
          ok: true,
          message: "Если данные совпадают с настройками учётной записи, код отправлен на указанную почту."
        });
      } catch (e) {
        console.error("Password reset email error:", e.code || "", e.message);
        return send(res, 503, {
          error: "Не удалось отправить письмо. Попробуйте позже или обратитесь к администратору."
        });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/auth/password-reset/verify") {
      try {
        cleanupPasswordResets();
        const input = await body(req),
          username = String(input.username || "")
            .trim()
            .toLowerCase(),
          code = String(input.code || "").trim();
        const user = Object.values(db.users || {}).find((x) => x.username === username && !x.disabled),
          record = user ? passwordResetCodes.get(user.id) : null;
        if (!record || record.expiresAt <= Date.now() || !/^[0-9]{6}$/.test(code)) {
          if (record && record.expiresAt <= Date.now()) passwordResetCodes.delete(user.id);
          return send(res, 400, { error: "Код неверный или срок его действия истёк. Запросите новый код." });
        }
        record.attempts++;
        const supplied = crypto.createHash("sha256").update(code).digest("hex"),
          a = Buffer.from(supplied, "hex"),
          b = Buffer.from(record.codeHash, "hex");
        if (record.attempts > 5 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          if (record.attempts >= 5) passwordResetCodes.delete(user.id);
          return send(res, 400, { error: "Код неверный или срок его действия истёк. Запросите новый код." });
        }
        passwordResetCodes.delete(user.id);
        const resetToken = crypto.randomBytes(32).toString("hex");
        const grant = { userId: user.id, expiresAt: Date.now() + PASSWORD_RESET_TOKEN_TTL };
        passwordResetTokens.set(resetToken, grant);
        setTimeout(() => {
          if (passwordResetTokens.get(resetToken) === grant) passwordResetTokens.delete(resetToken);
        }, PASSWORD_RESET_TOKEN_TTL);
        return send(res, 200, { ok: true, resetToken });
      } catch (e) {
        return send(res, 400, { error: "Не удалось проверить код" });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/auth/password-reset/complete") {
      try {
        cleanupPasswordResets();
        const input = await body(req),
          token = String(input.resetToken || ""),
          password = String(input.password || ""),
          confirmation = String(input.confirmPassword || ""),
          grant = passwordResetTokens.get(token);
        if (!grant || grant.expiresAt <= Date.now())
          return send(res, 400, { error: "Сеанс восстановления истёк. Запросите новый код." });
        if (!passwordValid(password)) return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
        if (password !== confirmation) return send(res, 400, { error: "Пароли не совпадают" });
        const user = db.users?.[grant.userId];
        if (!user || user.disabled) {
          passwordResetTokens.delete(token);
          return send(res, 400, { error: "Учётная запись недоступна" });
        }
        user.passwordHash = await passwordHash(password);
        passwordResetTokens.delete(token);
        passwordResetCodes.delete(user.id);
        for (const [sessionToken, session] of sessions) if (session.userId === user.id) sessions.delete(sessionToken);
        write(db);
        return send(res, 200, { ok: true, message: "Пароль успешно изменён. Теперь можно войти." });
      } catch (e) {
        return send(res, 400, { error: e.message || "Не удалось изменить пароль" });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/auth/account-setup/complete") {
      let client = null,
        transactionOpen = false;
      try {
        const input = await body(req),
          token = String(input.token || ""),
          newPassword = String(input.password || ""),
          confirmPassword = String(input.confirmPassword || ""),
          tokenHash = hashAccountSetupToken(token);
        if (!tokenHash) return send(res, 400, { error: "Ссылка недействительна или повреждена." });
        if (!passwordValid(newPassword))
          return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
        if (newPassword !== confirmPassword) return send(res, 400, { error: "Пароли не совпадают" });
        client = await pgStore.pool.connect();
        await client.query("BEGIN");
        transactionOpen = true;
        const candidate = await client.query(
          "SELECT user_id FROM account_setup_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW()",
          [tokenHash]
        );
        if (candidate.rowCount)
          await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            "account-setup:" + candidate.rows[0].user_id
          ]);
        const found = candidate.rowCount
          ? await client.query(
              "SELECT id,user_id,expires_at FROM account_setup_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW() FOR UPDATE",
              [tokenHash]
            )
          : candidate;
        if (!found.rowCount) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 400, {
            error: "Ссылка уже использована или срок её действия истёк. Попросите Создателя отправить новую."
          });
        }
        const db = read(),
          account = db.users?.[found.rows[0].user_id];
        if (!account || account.disabled) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 400, { error: "Учётная запись недоступна" });
        }
        if (account.passwordHash) {
          await client.query("UPDATE account_setup_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL", [
            account.id
          ]);
          await client.query("COMMIT");
          transactionOpen = false;
          return send(res, 409, { error: "Пароль для этой учётной записи уже создан. Войдите в TourBoard." });
        }
        account.passwordHash = await passwordHash(newPassword);
        write(db);
        await context.pendingDbWrite;
        await client.query("UPDATE account_setup_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL", [
          account.id
        ]);
        await client.query("COMMIT");
        transactionOpen = false;
        return send(res, 200, { ok: true, message: "Пароль создан. Теперь можно войти в личный кабинет." });
      } catch (error) {
        if (client && transactionOpen) await client.query("ROLLBACK").catch(() => {});
        console.error("Account setup completion error:", error.message);
        return send(res, 400, { error: error.message || "Не удалось создать пароль" });
      } finally {
        if (client) client.release();
      }
    }
    if (req.method === "POST" && u.pathname === "/api/auth/login") {
      try {
        const input = await body(req),
          username = String(input.username || "")
            .trim()
            .toLowerCase(),
          user = Object.values(db.users || {}).find((x) => x.username === username),
          ip = clientIp(req),
          userKey = "user:" + username,
          wait = Math.max(loginFailuresByIp.retryAfter(ip), loginFailuresByUsername.retryAfter(userKey));
        if (wait)
          return send(
            res,
            429,
            {
              error: "Слишком много неудачных попыток входа. Попробуйте через " + Math.ceil(wait / 60) + " мин.",
              code: "LOGIN_RATE_LIMITED"
            },
            { "Retry-After": String(wait) }
          );
        const passwordOk = await passwordVerify(String(input.password || ""), user?.passwordHash || MISSING_USER_HASH);
        if (!user || user.disabled || !passwordOk) {
          loginFailuresByIp.hit(ip);
          loginFailuresByUsername.hit(userKey);
          return send(res, 401, { error: "Неверный логин или пароль" });
        }
        loginFailuresByUsername.reset(userKey);
        if (user.role === "creator" && creatorLoginCodeEnabled()) {
          const to = loginCodeEmail(user);
          if (!to)
            return send(res, 503, {
              error: "Для входа нужен код на почту, но у учётной записи Создателя не указан Email."
            });
          cleanupLoginChallenges();
          for (const [key, value] of loginChallenges) if (value.userId === user.id) loginChallenges.delete(key);
          const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0"),
            challenge = crypto.randomBytes(32).toString("hex");
          loginChallenges.set(challenge, {
            userId: user.id,
            codeHash: hashLoginCode(code),
            expiresAt: Date.now() + LOGIN_CODE_TTL_MS,
            attempts: 0,
            ip,
            userKey
          });
          try {
            await resetMailTransport("info").sendMail({
              from: mailFrom("info"),
              to,
              subject: "Код входа в TourBoard",
              html: emailLayout({
                title: "Вход в TourBoard",
                preheader: "Код для входа действует 10 минут.",
                body:
                  paragraph("Код для входа в учётную запись Создателя:") +
                  highlight({ value: code, tonal: true, code: true }) +
                  paragraph(
                    "Код действует 10 минут. Вход выполняется с адреса " +
                      escapeHtml(ip || "неизвестно") +
                      ". Если это были не вы, срочно смените пароль.",
                    { size: 15, color: COLORS.muted, margin: "0" }
                  )
              }),
              text:
                "Код для входа в TourBoard: " +
                code +
                "\nКод действует 10 минут. Адрес входа: " +
                (ip || "неизвестно") +
                ". Если это были не вы, срочно смените пароль."
            });
          } catch (mailError) {
            loginChallenges.delete(challenge);
            console.error("Creator login code email error:", mailError.code || "", mailError.message);
            return send(res, 503, { error: "Не удалось отправить код входа на почту. Попробуйте позже." });
          }
          // 403, а не 200: клиент, который не знает про код (например, расширение), не решит, что вход выполнен.
          return send(res, 403, {
            error: "Мы отправили код на почту. Введите его, чтобы войти.",
            code: "LOGIN_CODE_REQUIRED",
            challenge,
            email: to.replace(/^(.).*(@.*)$/, "$1***$2")
          });
        }
        await context.trialActivation?.markLogin(user);
        setSession(res, user);
        return send(res, 200, { user: safeUser(user) });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/auth/login/verify") {
      try {
        cleanupLoginChallenges();
        const input = await body(req),
          challenge = String(input.challenge || ""),
          code = String(input.code || "").trim(),
          record = loginChallenges.get(challenge);
        if (!record)
          return send(res, 400, { error: "Срок действия кода истёк. Войдите заново.", code: "LOGIN_CODE_EXPIRED" });
        record.attempts++;
        const supplied = Buffer.from(hashLoginCode(code), "hex"),
          expected = Buffer.from(record.codeHash, "hex");
        if (!/^[0-9]{6}$/.test(code) || !crypto.timingSafeEqual(supplied, expected)) {
          // Неверный код считается неудачной попыткой входа: перебирать коды через новые письма тоже нельзя.
          loginFailuresByUsername.hit(record.userKey);
          if (record.attempts >= LOGIN_CODE_ATTEMPTS) {
            loginChallenges.delete(challenge);
            return send(res, 400, {
              error: "Код введён неверно слишком много раз. Войдите заново.",
              code: "LOGIN_CODE_EXPIRED"
            });
          }
          return send(res, 400, { error: "Неверный код. Проверьте письмо и попробуйте ещё раз." });
        }
        loginChallenges.delete(challenge);
        const user = read().users?.[record.userId];
        if (!user || user.disabled)
          return send(res, 400, { error: "Учётная запись недоступна", code: "LOGIN_CODE_EXPIRED" });
        await context.trialActivation?.markLogin(user);
        setSession(res, user);
        return send(res, 200, { user: safeUser(user) });
      } catch (e) {
        return send(res, 400, { error: "Не удалось проверить код" });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/auth/logout") {
      clearSession(req, res);
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET" && u.pathname === "/api/auth/me") {
      const user = currentUser(req);
      return user
        ? send(res, 200, { user: safeUser(user), access: organizationAccessState(db, user) })
        : send(res, 401, { error: "Не авторизован" });
    }
    if (req.method === "POST" && u.pathname === "/api/account") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Изменять логин и пароль может только Создатель" });
      try {
        const input = await body(req),
          currentPassword = String(input.currentPassword || ""),
          username = String(input.username || "")
            .trim()
            .toLowerCase(),
          newPassword = String(input.newPassword || "");
        if (!(await passwordVerify(currentPassword, user.passwordHash)))
          return send(res, 401, { error: "Текущий пароль указан неверно" });
        if (!validateUsername(username)) return send(res, 400, { error: "Логин: 3–40 символов или корректный Email" });
        if (Object.values(db.users || {}).some((x) => x.id !== user.id && x.username === username))
          return send(res, 409, { error: "Такой логин уже существует" });
        if (newPassword && !passwordValid(newPassword))
          return send(res, 400, { error: "Новый пароль должен содержать не менее 10 символов" });
        const stored = db.users[user.id];
        stored.username = username;
        if (newPassword) stored.passwordHash = await passwordHash(newPassword);
        write(db);
        for (const [token, session] of sessions) {
          if (session.userId === user.id) sessions.delete(token);
        }
        setSession(res, stored);
        return send(res, 200, { ok: true, user: safeUser(stored) });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/account/password") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role === "creator")
        return send(res, 403, { error: "Для Создателя изменение пароля доступно в настройках учётной записи" });
      try {
        const input = await body(req),
          currentPassword = String(input.currentPassword || ""),
          newPassword = String(input.newPassword || ""),
          confirmPassword = String(input.confirmPassword || "");
        if (!(await passwordVerify(currentPassword, user.passwordHash)))
          return send(res, 401, { error: "Текущий пароль указан неверно" });
        if (!passwordValid(newPassword))
          return send(res, 400, { error: "Новый пароль должен содержать от 10 до 200 символов" });
        if (newPassword !== confirmPassword) return send(res, 400, { error: "Новые пароли не совпадают" });
        const stored = db.users?.[user.id];
        if (!stored) return send(res, 404, { error: "Пользователь не найден" });
        stored.passwordHash = await passwordHash(newPassword);
        write(db);
        for (const [token, session] of sessions) {
          if (session.userId === user.id) sessions.delete(token);
        }
        setSession(res, stored);
        return send(res, 200, { ok: true });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    return NOT_HANDLED;
  };
}

module.exports = { createAuthRoutes };
