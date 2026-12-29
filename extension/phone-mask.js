/* One Russian phone input mask shared by the cabinet, booking and extension. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && root.document) {
    root.TBPhoneMask = api;
    api.install(root.document);
  }
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";
  const selector = 'input[type="tel"],input[name="phone"],input[name="newClientPhone"]';
  const placeholder = "+7 (___) ___-__-__";
  const errorMessage = "Введите телефон в формате +7 (ХХХ) ХХХ-ХХ-ХХ.";
  const digitsOnly = (value) => String(value ?? "").replace(/\D/g, "");
  function parse(value, partial = false) {
    const raw = String(value ?? "").trim();
    if (!raw) return { digits: "", prefix: false, prefixDigits: 0 };
    if (!/^\+?[\d\s().-]*$/.test(raw)) return null;
    const all = digitsOnly(raw);
    if (raw.startsWith("+")) {
      if (!all) return partial ? { digits: "", plus: true, prefixDigits: 0 } : null;
      if (all[0] !== "7" || all.length > 11) return null;
      return { digits: all.slice(1), prefix: true, prefixDigits: 1 };
    }
    if (!all) return null;
    if (all.length === 11 && /^[78]/.test(all)) return { digits: all.slice(1), prefix: true, prefixDigits: 1 };
    if (all.length === 10) return { digits: all, prefix: true, prefixDigits: 0 };
    if (partial && all.length < 10) {
      const prefixDigits = /^[78]/.test(all) ? 1 : 0;
      return { digits: all.slice(prefixDigits), prefix: true, prefixDigits };
    }
    return null;
  }
  function formatNational(national, prefix = true) {
    if (!national) return prefix ? "+7" : "";
    let value = "+7 (" + national.slice(0, 3);
    if (national.length >= 3) value += ")";
    if (national.length > 3) value += " " + national.slice(3, 6);
    if (national.length > 6) value += "-" + national.slice(6, 8);
    if (national.length > 8) value += "-" + national.slice(8, 10);
    return value;
  }
  // null means non-Russian, incomplete or malformed. Never truncate a saved
  // international or multi-number contact into a different Russian number.
  function formatComplete(value) {
    const parsed = parse(value);
    return parsed && parsed.digits.length === 10 ? formatNational(parsed.digits) : null;
  }
  function caretPosition(value, count) {
    if (count <= 0) return Math.min(value.length, value.startsWith("+7 (") ? 4 : 2);
    let national = 0;
    for (let i = 2; i < value.length; i++) {
      if (/\d/.test(value[i]) && ++national === count) {
        let next = i + 1;
        while (next < value.length && !/\d/.test(value[next])) next++;
        return next;
      }
    }
    return value.length;
  }
  const states = new WeakMap();
  function isPhoneInput(input) {
    return (
      !!input?.matches?.(selector) && !input.closest("#orgSettingsForm, #crmRequisitesForm, #organizationCreateForm")
    );
  }
  function maskFields(root) {
    if (root?.matches?.(selector)) return isPhoneInput(root) ? [root] : [];
    return Array.from(root?.querySelectorAll?.(selector) || []).filter(isPhoneInput);
  }
  function configure(input, preserveLegacy, force = false) {
    if (!force && states.has(input)) return states.get(input);
    input.type = "tel";
    input.inputMode = "tel";
    input.placeholder = placeholder;
    input.autocomplete = "tel";
    input.setCustomValidity("");
    const original = input.value;
    const formatted = formatComplete(original);
    if (formatted != null) input.value = formatted;
    const state = {
      last: input.value,
      legacy: preserveLegacy && original.trim() && formatted == null ? original : null
    };
    states.set(input, state);
    return state;
  }
  // Call this after a form is populated asynchronously with saved contact data.
  function refresh(root, { preserveLegacy = true } = {}) {
    for (const input of maskFields(root)) configure(input, preserveLegacy, true);
  }
  function apply(input, state, event) {
    input.setCustomValidity("");
    const raw = input.value;
    if (raw === state.last) return;
    state.legacy = null;
    const parsed = parse(raw, true);
    if (!parsed) {
      // Reject an extra keystroke instead of silently discarding digits from
      // pasted numbers. An invalid pasted value remains editable but cannot save.
      if (event?.inputType === "insertText" && String(event.data || "").length === 1 && parse(state.last, true)) {
        const pos = Math.max(0, (input.selectionStart ?? raw.length) - String(event.data || "").length);
        input.value = state.last;
        input.setSelectionRange(Math.min(pos, input.value.length), Math.min(pos, input.value.length));
      }
      state.last = input.value;
      return;
    }
    const before = digitsOnly(raw.slice(0, input.selectionStart ?? raw.length)).length - parsed.prefixDigits;
    const value = parsed.plus ? "+" : formatNational(parsed.digits, parsed.prefix);
    input.value = value;
    state.last = value;
    const pos =
      raw.length === 0 || !parsed.digits || before >= parsed.digits.length
        ? value.length
        : caretPosition(value, before);
    input.setSelectionRange(pos, pos);
  }
  function install(doc) {
    const init = (root) => maskFields(root).forEach((input) => configure(input, true));
    init(doc);
    if (doc.defaultView?.MutationObserver) {
      new doc.defaultView.MutationObserver((records) => {
        for (const record of records) for (const node of record.addedNodes) init(node);
      }).observe(doc.documentElement, { childList: true, subtree: true });
    }
    doc.addEventListener(
      "focusin",
      (event) => {
        const input = event.target;
        if (!isPhoneInput(input)) return;
        const state = configure(input, true);
        if (state.last !== input.value) apply(input, state);
      },
      true
    );
    doc.addEventListener(
      "beforeinput",
      (event) => {
        const input = event.target;
        if (!isPhoneInput(input) || event.isComposing || input.readOnly || input.disabled) return;
        const state = configure(input, false);
        if (event.inputType === "insertText" && event.data && !/^[+\d\s().-]+$/.test(event.data)) {
          event.preventDefault();
          return;
        }
        // Delete national digits, not auto-inserted punctuation. This also lets
        // backspace remove an empty +7 prefix, so optional fields stay optional.
        if (!["deleteContentBackward", "deleteContentForward"].includes(event.inputType)) return;
        const value = input.value,
          parsed = parse(value, true);
        if (!parsed || !value.startsWith("+7") || input.selectionStart == null || input.selectionEnd == null) return;
        if (input.selectionStart === 0 && input.selectionEnd === value.length) return;
        const count = (at) => Math.max(0, digitsOnly(value.slice(0, at)).length - 1);
        let from = count(input.selectionStart),
          to = count(input.selectionEnd);
        if (from === to) {
          if (event.inputType === "deleteContentBackward") from = Math.max(0, from - 1);
          else to = Math.min(parsed.digits.length, to + 1);
        }
        event.preventDefault();
        const digits = parsed.digits.slice(0, from) + parsed.digits.slice(to);
        const next = digits ? formatNational(digits) : "";
        input.value = next;
        state.last = next;
        state.legacy = null;
        input.setCustomValidity("");
        const pos = next ? caretPosition(next, from) : 0;
        input.setSelectionRange(pos, pos);
        input.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
      },
      true
    );
    const onInput = (event) => {
      const input = event.target;
      if (!isPhoneInput(input) || event.isComposing || input.readOnly || input.disabled) return;
      apply(input, configure(input, false), event);
    };
    doc.addEventListener("input", onInput, true);
    doc.addEventListener("change", onInput, true);
    doc.addEventListener(
      "focusout",
      (event) => {
        if (isPhoneInput(event.target)) event.target.setCustomValidity("");
      },
      true
    );
    doc.addEventListener(
      "reset",
      (event) => {
        const fields = maskFields(event.target);
        fields.forEach((input) => {
          states.delete(input);
          input.setCustomValidity("");
        });
        // Reset is dispatched before form values are restored.
        Promise.resolve().then(() => fields.forEach((input) => configure(input, false)));
      },
      true
    );
    doc.addEventListener(
      "submit",
      (event) => {
        for (const input of maskFields(event.target)) {
          if (input.disabled || input.readOnly || input.closest("[hidden]")) continue;
          const state = configure(input, false);
          const value = input.value.trim();
          if (!value) {
            input.value = "";
            state.last = "";
            input.setCustomValidity("");
            continue;
          }
          const complete = formatComplete(value);
          if (complete != null) {
            input.value = complete;
            state.last = complete;
            input.setCustomValidity("");
            continue;
          }
          if (state.legacy === input.value) continue;
          event.preventDefault();
          event.stopImmediatePropagation();
          input.setCustomValidity(errorMessage);
          input.reportValidity();
          return;
        }
      },
      true
    );
  }
  return { formatComplete, parse, formatNational, isPhoneInput, refresh, install };
});
