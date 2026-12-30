"use strict";

const COLLECTION_SIGNAL_TYPES = Object.freeze([
  "crm_share_first_opened",
  "crm_contact_clicked",
  "crm_share_reopened",
  "crm_share_not_opened"
]);
const SIGNAL_TYPES = Object.freeze([
  "crm_share_first_opened",
  "crm_booking_request",
  "crm_contact_clicked",
  "crm_share_reopened",
  "crm_share_high_interest",
  "crm_share_not_opened"
]);
const DEFAULT_SIGNAL_TYPES = Object.freeze(["crm_share_first_opened", "crm_booking_request", "crm_contact_clicked"]);

function supportedSignalTypes(crmEnabled) {
  return crmEnabled === true ? SIGNAL_TYPES : COLLECTION_SIGNAL_TYPES;
}

function tariffSignalTypes(tariff) {
  if (!tariff) return [];
  const supported = supportedSignalTypes(tariff.crmEnabled);
  const configured = Array.isArray(tariff.messengerSignalTypes) ? tariff.messengerSignalTypes : supported;
  return supported.filter((type) => configured.includes(type));
}

function validateTariffSignalTypes(value, crmEnabled) {
  const supported = supportedSignalTypes(crmEnabled);
  if (!Array.isArray(value) || value.some((type) => !supported.includes(type)))
    throw new Error("Выберите допустимые типы уведомлений для этого тарифа");
  return supported.filter((type) => value.includes(type));
}

module.exports = {
  COLLECTION_SIGNAL_TYPES,
  SIGNAL_TYPES,
  DEFAULT_SIGNAL_TYPES,
  supportedSignalTypes,
  tariffSignalTypes,
  validateTariffSignalTypes
};
