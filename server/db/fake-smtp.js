"use strict";

// A minimal SMTP server for tests: accepts any login and keeps every message in memory,
// so a test can check that an email was sent and read the link inside it.

const net = require("node:net");

function decodeQuotedPrintable(text) {
  return text
    .replace(/=\r?\n/g, "")
    .replace(/(?:=[0-9A-F]{2})+/gi, (encoded) => Buffer.from(encoded.replace(/=/g, ""), "hex").toString("utf8"));
}

function startFakeSmtp() {
  const messages = [];
  const rejectRecipients = new Set();
  const rejectData = new Map();
  const server = net.createServer((socket) => {
    let buffer = "",
      inData = false,
      data = "",
      envelope = { from: "", to: [] };
    const reply = (line) => socket.write(line + "\r\n");
    reply("220 fake-smtp ready");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let index;
      while ((index = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            const rejection = envelope.to.map((address) => rejectData.get(address)).find(Boolean);
            if (!rejection)
              messages.push({ from: envelope.from, to: envelope.to, raw: data, text: decodeQuotedPrintable(data) });
            data = "";
            envelope = { from: "", to: [] };
            reply(rejection || "250 OK: queued");
          } else data += (line.startsWith("..") ? line.slice(1) : line) + "\n";
          continue;
        }
        const command = line.slice(0, 4).toUpperCase();
        if (command === "EHLO") socket.write("250-fake-smtp\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n");
        else if (command === "HELO") reply("250 fake-smtp");
        else if (command === "AUTH")
          reply("235 Authentication successful"); // AUTH PLAIN with the credentials inline
        else if (command === "MAIL") {
          envelope.from = (line.match(/<([^>]*)>/) || [])[1] || "";
          reply("250 OK");
        } else if (command === "RCPT") {
          const address = (line.match(/<([^>]*)>/) || [])[1] || "";
          if (rejectRecipients.has(address)) reply("550 Recipient rejected for test");
          else {
            envelope.to.push(address);
            reply("250 OK");
          }
        } else if (command === "DATA") {
          inData = true;
          reply("354 End data with <CR><LF>.<CR><LF>");
        } else if (command === "QUIT") {
          reply("221 Bye");
          socket.end();
        } else if (command === "RSET" || command === "NOOP") reply("250 OK");
        else reply("250 OK");
      }
    });
    socket.on("error", () => {});
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        port: server.address().port,
        messages,
        rejectRecipients,
        rejectData,
        // Environment for server.js: both mail channels go to this server without TLS.
        env() {
          const port = String(server.address().port);
          const env = {};
          for (const channel of ["INFO", "OFFERS"]) {
            env["SMTP_" + channel + "_HOST"] = "127.0.0.1";
            env["SMTP_" + channel + "_PORT"] = port;
            env["SMTP_" + channel + "_SECURE"] = "false";
            env["SMTP_" + channel + "_PASS"] = "test-password";
          }
          return env;
        },
        close: () => new Promise((done) => server.close(done))
      })
    )
  );
}

module.exports = { startFakeSmtp };
