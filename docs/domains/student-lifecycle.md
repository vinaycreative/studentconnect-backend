# Student Lifecycle Domain

**Version:** 1.0
**Status:** Approved business requirements
**Database:** [Student Lifecycle](../database/03-student-lifecycle.md)

## Purpose

Manage student enquiries, counseling, student profiles, admissions, enrollments, batch participation and documents.

## 1. Student Enquiries

- Enquiries belong to the institute and may identify a preferred branch.
- Support manual registration and public website submissions.
- An enquiry may express interest in multiple courses.
- Capture student contact details, guardian information, enquiry source and relevant messages.
- Enquiries may be assigned to authorized counselors or staff.
- Existing students may enquire about additional courses.
- An enquiry does not automatically create a registered student or authentication account.

### Enquiry lifecycle

- New
- Contacted
- Interested
- Follow-up
- Converted
- Lost

Preserve conversion information and loss reasons.

## 2. Counseling and Follow-ups

- Maintain multiple interactions against an enquiry.
- Support counseling notes, interaction outcomes and scheduled follow-ups.
- Record the responsible staff member and completion information.
- Preserve previous interactions when scheduling additional follow-ups.
- Derive upcoming follow-ups from pending scheduled activities.
- Enquiry visibility and assignment must respect institute and branch authorization.

## 3. Student Profiles

A student profile represents a persistent relationship between a student and an institute.

- Maintain one profile per student within an institute.
- Assign an institute-specific student code.
- Maintain personal, contact, address and educational information.
- Store guardian information within the student profile.
- Support multiple guardian details with one designated primary guardian.
- Student profiles are institute-level resources, not permanently owned by a branch.
- Reuse existing profiles for additional admissions and readmissions.
- Support search, filtering, bulk import and export.
- Preserve historical records when a student becomes inactive or archived.

Independent guardian accounts and guardian relationship management are outside the initial scope.

## 4. Student Authentication and Portal Activation

- Student profiles may exist without authentication accounts.
- A global student authentication identity may link to profiles across multiple institutes.
- Linking requires verified student authorization.
- Institutes cannot search or access unrelated global student identities.
- Portal activation is independent of admission.
- Student contact information and authentication identifiers serve different purposes.
- Shared guardian contact details must not cause unrelated student profiles to be merged.

Authentication mechanisms follow the foundation domain and approved security decisions.

## 5. Admissions

Support two admission paths:

- Direct admission without an enquiry.
- Admission through enquiry conversion.

During admission:

1. Identify or create the institute-specific student profile.
2. Select the course and branch.
3. Associate an academic session where applicable.
4. Establish the enrollment.
5. Establish the student fee agreement and applicable installment schedule.
6. Assign a batch if available and requested.
7. Record enquiry conversion where applicable.

Related admission records must be created atomically.

Admission does not require initial payment, immediate batch assignment or Student Portal activation.

Admission and enrollment represent the same business lifecycle and do not require independent admission entities.

## 6. Student Enrollments

An enrollment represents a student's participation in a particular course.

- A student may participate in multiple courses simultaneously.
- Each enrollment has independent course, branch, academic session and admission information.
- Each enrollment has independent financial obligations and batch participation.
- Students may enroll in courses at different branches of the same institute.
- Course availability must be validated for the selected branch.
- Repeat enrollment is supported where appropriate.
- Prevent accidental duplicate active enrollments.
- Preserve historical enrollments when a student joins another course.

### Enrollment lifecycle

- Active
- On hold
- Completed
- Cancelled

Enrollment status is independent of payment status.

Cancellation must not automatically delete financial or academic history.

## 7. Batch Participation

- Batch assignment belongs to an enrollment rather than directly to a student profile.
- A student may have separate batch assignments for different course enrollments.
- Each enrollment may have one effective batch assignment at a time.
- Batch assignment may occur after admission.
- The selected batch must match the applicable course and branch.
- Enforce configured batch capacity.
- Support optional batch-specific roll numbers.
- Roll numbers must be unique within the batch for concurrent assignments.
- Preserve assignment dates and historical participation.

Current batch membership and student counts must derive from effective assignments.

## 8. Batch and Branch Transfers

- Authorized staff may transfer students between compatible batches.
- Support branch transfers without recreating the student profile.
- Validate destination course availability and batch capacity.
- Close the previous batch assignment and establish the new assignment.
- Preserve effective dates and transfer reasons.
- Update the enrollment's current branch when applicable.
- Preserve previous attendance, examination and financial records.
- Record important transfer operations in the audit history.

A branch transfer must not automatically replace the student's agreed fees with the destination branch's current course price.

Any financial changes require an authorized finance operation.

## 9. Student Documents

- Support uploading student-related documents and supporting records.
- Associate documents with the relevant institute-specific student profile.
- Maintain document type, name and verification information.
- Authorized staff may verify or reject documents.
- Reuse centralized file management.
- Student documents are private by default.
- Document access must respect institute and resource authorization.

Student ID cards support printed and digital rendering from approved student and institute information. Card identifiers are separate from permanent student codes and may be generated by StudentConnect or supplied by the institute. Replacing or revoking a card invalidates its identifier. Cards are institute-wide; batch transfers and enrollment completion do not change card validity. Archiving a student revokes the active card, and inactive students cannot resolve scans. Bulk issuance is transactional and bounded to 100 cards per request. Card layout and barcode rendering remain client responsibilities.

## 10. Student and Enrollment Visibility

- Institute-wide authorized members may access applicable student profiles across branches.
- Branch-restricted members may access student profiles through authorized enrollment relationships.
- Access to a shared student profile does not automatically grant access to unrelated branch enrollments, fees or academic records.
- Students may access only their own authorized institute profiles and associated records.
- Public website visitors cannot access registered student records.

## 11. Business Invariants

- One persistent student profile per institute-specific student identity.
- Student profiles, authentication accounts, enrollments and batch assignments have independent responsibilities.
- Multiple simultaneous course enrollments are supported.
- Every enrollment has its own logical fee agreement.
- Admission does not depend on payment completion.
- Batch participation must preserve historical assignments.
- Academic and financial history must survive transfers and enrollment cancellation.
- Cross-tenant student relationships are prohibited.
- Student counts and enrollment counts are independent metrics.
- Historical records must not be silently overwritten.

## 12. Dependencies

- Foundation: institutes, branches, memberships and authentication.
- Academic structure: sessions, courses, batches and course availability.
- Finance: fee agreements, installment schedules and financial adjustments.
- Academic operations: attendance, assignments and examination participation.
- Communication: enquiry follow-ups, admission confirmations and notifications.
- Website: public enquiry generation.
- Shared infrastructure: files, imports, exports and audit records.

## 13. Pending Decisions

- Exact duplicate active enrollment detection rules.
- Partial conversion of enquiries containing multiple course interests.
- Student authentication activation and recovery mechanisms.
- Historical branch attribution before initial batch assignment.
- Document retention and verification policies.

Resolve applicable pending decisions before implementing affected operations. Do not infer business policies from the superseded implementation.
