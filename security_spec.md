# OSLCS Firestore Security Specification

## 1. Data Invariants
1. **Admin-Only ID Card Creation & Generation**: Only verified administrators (`isAdmin()`) may `create`, `read`, `update`, or `delete` documents in `employees`, `employee_codes`, `counters`, `downloads`, and `activity_logs`. Public/unauthenticated visitors have zero write or read access to employee records or ID generation counters.
2. **Unique Monotonic Employee Codes**: Every `employees/{employeeId}` document created by an admin MUST be accompanied by an atomic `employee_codes/{codeKey}` creation in the same transaction (`existsAfter` + `getAfter`), and `counters/oslcs2024_sequence.count` may only increment by `+1` starting at `10107`.
3. **PII Isolation**: All employee names, mobile numbers, and photographs in `employees` are strictly restricted to verified administrators (`get` for `isAdmin()`, `list` for `isVerifiedAdminEmail()`).
4. **Status & Immutability Integrity**: Newly created employee records initialize with `status == 'approved'` and immutable identity fields (`employeeCode`, `applicationNumber`, `codeKey`, `submittedAt`) cannot be altered after creation.
5. **Server Time Integrity**: All `submittedAt`, `updatedAt`, `downloadedAt`, and `createdAt` fields MUST equal `request.time` on creation/update.
6. **Payload Size Guards**: All string fields have bounded `.size()` constraints and `photoDataUrl` is restricted to `<= 450000` bytes with a valid base64 `data:image/*` prefix.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Public or unauthenticated `create` on `/employees` attempting to bypass admin-only card generation.
2. Public or unauthenticated `create` or `update` on `/counters/oslcs2024_sequence` or `/employee_codes/{codeKey}`.
3. Public `list` or `get` query on `/employees` to scrape employee mobile numbers or photos.
4. Non-admin authenticated user attempting to `create` on `/employees`, `/downloads`, or `/activity_logs`.
5. Admin `create` on `/employees` with an extra shadow field `isVerified: true` (shadow field injection).
6. Admin `create` on `/employees` without creating the matching `/employee_codes/{codeKey}` lock document in the same transaction.
7. Admin `create` on `/employees` with a 1MB junk `fullName` string (resource exhaustion).
8. Admin `create` on `/employees` with a spoofed `submittedAt` timestamp in the past.
9. Unverified email admin (`email_verified: false`) attempting to `list` or `create` `/employees`.
10. Admin `update` on `/employees/{id}` attempting to mutate immutable `employeeCode` or `submittedAt`.
11. Admin `update` on `/counters/oslcs2024_sequence` decrementing or skipping `count` (`count != existing.count + 1`).
12. Public `create` on `/admin_users/{id}` or `/admins/{uid}` attempting privilege escalation.
13. Public or unverified-user read/write on `/pdf_documents/{pdfDocId}` attempting unauthorized access to PDF Studio history.
14. Admin `create` on `/pdf_documents/{pdfDocId}` with `fileSizeBytes > 26214400` (exceeding 25 MB limit) or shadow field injection.
15. Admin `update` on `/pdf_documents/{pdfDocId}` attempting to mutate immutable `uploadedAt`, `originalFilename`, or `originalSizeBytes`.

