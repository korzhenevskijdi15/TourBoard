"use strict";

// Organization identity is independent of permission level. Legacy employees have adminId;
// newly created employees also carry the canonical organizationId. The original owner is
// the account whose ID equals the organization ID, never a promoted employee.
function organizationIdForMember(user) {
  if (!user || !["admin", "manager"].includes(user.role)) return null;
  return user.organizationId || user.adminId || (user.role === "admin" ? user.id : null);
}
function isPrimaryAdmin(user) {
  return !!user && user.role === "admin" && organizationIdForMember(user) === user.id && !user.adminId;
}
function isOrganizationEmployee(user) {
  const orgId = organizationIdForMember(user);
  return !!orgId && user.id !== orgId;
}

module.exports = { organizationIdForMember, isPrimaryAdmin, isOrganizationEmployee };
