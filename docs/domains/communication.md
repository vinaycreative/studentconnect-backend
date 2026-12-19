# Communication Domain

**Version:** 1.0
**Status:** Approved business requirements
**Database:** `../database/06-communication-website.md`

## Purpose

Manage institute announcements, individual notifications, automated reminders, guardian communication and external message delivery.

## 1. Communication Model

Support two communication sources:

- Manual announcements created by authorized institute members.
- Automated notifications triggered by business events.

Announcements, recipient notifications and external deliveries have independent responsibilities and lifecycles.

Communication must remain isolated within the applicable institute.

Examination notifications use recipient-specific `institute_notifications` rows with stable event keys. Publication notifications are created transactionally from the frozen examination eligibility roster; duplicate event retries are ignored. Student read state is stored only in `read_at`. BE-17 currently covers in-app publication and official result publication events; reminders, rescheduling and cancellation delivery depend on lifecycle/scheduling support and remain pending.

## 2. Communication Channels

### Initial channels

- In-app notifications.
- Email.

### Extended channels

- WhatsApp.
- SMS.
- Push notifications.

Institutes may configure available communication channels according to their subscription entitlements.

External communication providers must not determine core business behavior.

## 3. Announcements

- Authorized members may create announcements with a title, content and optional attachments.
- Support normal and important priority levels.
- Support immediate and scheduled publication.
- Allow channel selection and optional expiration dates.
- Create one announcement regardless of the number of recipients.
- Preserve published announcement and delivery history.

### Announcement lifecycle

- Draft
- Scheduled
- Published
- Cancelled
- Archived

Draft announcements must not be visible to recipients.

Cancelling an announcement must not erase previously completed external deliveries.

## 4. Audience Targeting

Announcements may target:

- All students within an institute.
- All institute staff.
- Entire institute audiences.
- Students or staff within selected branches.
- Students enrolled in selected courses.
- Students assigned to selected batches.
- Individual students.
- Individual institute members.

Multiple audience selections are supported.

- Resolve eligible recipients at publication time.
- Deduplicate recipients belonging to overlapping audiences.
- Preserve the original publication audience.
- Staff may target only audiences within their authorized scope.
- Academic targeting must use applicable enrollment and batch participation.

## 5. Individual Notifications

- Maintain recipient-specific notification records.
- Notifications belong to institute-specific student profiles or institute memberships.
- Support notification titles, messages, types and relevant navigation context.
- Maintain independent read and unread states.
- Support optional expiration.
- Prevent duplicate automated notifications.
- Students and members may access only their authorized notification records.

A global authentication identity must not cause notifications from different institutes to be mixed.

Notification navigation references do not grant access to the referenced resources.

## 6. Automated Business Notifications

| Business event                   | Communication           |
| -------------------------------- | ----------------------- |
| Admission confirmed              | Admission confirmation  |
| Payment recorded                 | Payment confirmation    |
| Receipt available                | Receipt notification    |
| Installment approaching          | Upcoming fee reminder   |
| Installment overdue              | Overdue fee reminder    |
| Student absence finalized        | Absence notification    |
| Lecture rescheduled or cancelled | Schedule update         |
| Learning material published      | Material notification   |
| Assignment published             | Assignment notification |
| Assignment deadline approaching  | Deadline reminder       |
| Examination scheduled            | Examination reminder    |
| Results published                | Result notification     |

Notifications are consequences of business operations and must not directly modify academic or financial records.

## 7. Automated Reminders

- Institutes may enable or disable applicable reminder categories.
- Support configurable reminder intervals before and after due dates.
- Evaluate reminder eligibility using current authoritative business records.
- Prevent repeated delivery of the same scheduled reminder.
- Respect recipient preferences and available communication channels.
- Revalidate pending reminders before external delivery.

Fee reminders must stop when the corresponding obligation is satisfied or superseded.

Cancelled lectures, assignments or examinations must not continue generating obsolete reminders.

## 8. Guardian Communication

- Support communication using guardian contact information from student profiles.
- Use the designated primary guardian where applicable.
- Guardian notifications may include fee reminders, payment confirmations, absence alerts and other authorized notices.
- Guardian communication must respect applicable preferences and contact eligibility.
- Preserve the actual destination used for historical external deliveries.

Independent guardian accounts and guardian dashboards are outside the initial scope.

## 9. Communication Preferences

Institute-level configuration may define:

- Enabled channels.
- Enabled notification categories.
- Reminder schedules.
- Guardian communication preferences.

Students and institute members may maintain applicable recipient-specific preferences.

Distinguish optional communications from essential service and administrative notices.

Communication preferences must not bypass subscription entitlements or authorization restrictions.

## 10. External Delivery Management

- A notification may have multiple external deliveries.
- Support independent student, guardian and staff destinations.
- Preserve the recipient address used for each delivery.
- Track delivery channel, provider, delivery status and failure information.
- Support controlled retries for temporary delivery failures.
- Prevent unnecessary duplicate external messages.
- Preserve relevant communication history.

### Delivery lifecycle

- Pending
- Processing
- Sent
- Delivered
- Failed
- Cancelled

Sent and delivered represent different states. Delivery confirmation depends on the communication provider's supported capabilities.

An external delivery failure must not remove the corresponding in-app notification.

## 11. Reliability

- Business operations must remain successful when communication providers are unavailable.
- Communication events must be reliably recorded alongside applicable business transactions.
- External messages must be processed outside business transactions.
- Retried processing must not duplicate notification records or business effects.
- Scheduled announcements and reminders must support reliable execution.
- Sensitive message content and recipient information must remain protected.

Background processing follows the approved shared infrastructure architecture.

## 12. Business Invariants

- Announcements, notifications and deliveries have independent lifecycles.
- Overlapping audiences must not generate duplicate recipient notifications.
- Communication must respect tenant, branch and recipient authorization.
- Automated notifications must derive from valid business events.
- Outdated reminders must not continue after the underlying obligation is resolved.
- Notification failures must not invalidate financial or academic operations.
- Private attachments must remain protected.
- Communication history must remain traceable.
- Cross-tenant communication relationships are prohibited.

## 13. Dependencies

- Foundation: institutes, branches, memberships and permissions.
- Student lifecycle: student profiles, guardians and enrollments.
- Finance: payment events, installments and outstanding obligations.
- Academic operations: lectures, attendance, assignments and examinations.
- Platform: communication entitlements and usage limits.
- Shared infrastructure: files, background events, scheduled processing and auditing.

## 14. Pending Decisions

- Email and extended communication providers.
- Default reminder intervals and frequency limits.
- Guardian contact verification and communication consent.
- Essential versus optional notification categories.
- Notification and delivery history retention.
- Published announcement correction and withdrawal behavior.
- External delivery retry and failure policies.
- Communication usage limit measurement.

Resolve applicable pending decisions before implementing affected operations. Do not introduce additional communication channels or providers without explicit approval.
