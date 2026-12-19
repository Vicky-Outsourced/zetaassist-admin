# ZetaAssist Admin Panel V1
## Product Requirements Document (PRD)

**Version:** 1.0  
**Status:** Approved for implementation  
**Product:** ZetaAssist Admin Panel  
**Platform:** Web Application  
**Frontend & Backend:** Next.js, TypeScript  
**Database:** Existing PostgreSQL Database  
**ORM:** Prisma

---

# 1. Project Overview

## 1.1 Purpose

The ZetaAssist Admin Panel is an internal web application designed to manage and operate the ZetaAssist customer platform.

It will provide authorized administrators with a centralized interface to manage customers, bookings, purchases, recurring orders, products, services, stores, inventory, content, notifications and other operational activities.

The application will integrate with the existing ZetaAssist customer application and use the same PostgreSQL database.

The primary objective of V1 is to deliver a functional administrative system that enables the business to begin and manage day-to-day operations efficiently.

## 1.2 Product Objectives

1. Centralize ZetaAssist operational management.
2. Provide administrators with visibility into customer activities and transactions.
3. Simplify booking, purchase and fulfilment management.
4. Manage products, services, stores and inventory.
5. Manage customer-facing content and promotions.
6. Provide basic operational reports.
7. Maintain accountability through administrative audit logs.
8. Establish an extensible architecture for future enhancements.

## 1.3 V1 Development Principles

- Prioritize functionality and operational readiness.
- Avoid unnecessary complexity and over-engineering.
- Implement straightforward workflows.
- Reuse existing customer platform data and business rules.
- Keep administrative and customer authentication separate.
- Keep the frontend and backend within one Next.js application.
- Defer advanced functionality until the base application is operational.

---

# 2. Scope

## 2.1 Included in V1

The application will contain the following modules:

1. Dashboard
2. Customer Management
3. Admin User Management
4. Booking Management
5. Purchase Management
6. Recurring Order Management
7. Custom Request Management
8. Delivery and Fulfilment Management
9. Store Management
10. Product Category Management
11. Product Management
12. Service Category Management
13. Service Management
14. Inventory Management
15. Homepage and Banner Management
16. Offers and Promotions Management
17. Notification Management
18. FAQ and Contact Information Management
19. Media Management
20. Reports
21. Audit Logs
22. Basic System Settings

## 2.2 Excluded from V1

The following features are explicitly deferred:

- Customer-to-store mapping.
- Priority-based customer-to-store assignment.
- Store-specific pricing.
- Store-specific inventory.
- Advanced store management workflows.
- Delivery-agent application.
- Live delivery tracking.
- Online payment gateway integration.
- Automated refund processing.
- Accounting and tax management.
- Profit and loss reporting.
- Advanced analytics and forecasting.
- Configurable workflow engines.
- Complex permission management.
- Customer support ticketing system.
- Automated customer-service workflows.
- Separate admin registration page.
- Separate admin profile-management module.

These exclusions must not unnecessarily restrict future development.

---

# 3. User Roles and Access Control

## 3.1 Available Roles

V1 will support exactly two administrative roles.

### Super Admin

The Super Admin has complete administrative authority.

Responsibilities:

- Access all application modules.
- Manage administrative users.
- Assign administrative roles.
- Activate and deactivate administrative accounts.
- Update administrative user passwords through the Edit User screen.
- Manage products, services and stores.
- Manage bookings, purchases and recurring orders.
- Manage inventory and fulfilment.
- Manage customer-facing content.
- Manage operational settings.
- View audit logs.
- Access reports.

### Operations Manager

The Operations Manager handles routine business operations independently.

Responsibilities:

- Access operational modules.
- View and manage customers.
- Manage bookings and cancellation requests.
- Manage purchases and payment-status updates.
- Manage recurring orders.
- Manage custom requests.
- Manage delivery and fulfilment.
- Manage products and services.
- Manage product categories and service categories.
- Manage stores and store assignments.
- Manage inventory.
- Manage banners, offers, FAQs and notifications.
- View reports.
- View audit logs.

Restrictions:

- Cannot create or deactivate administrative accounts.
- Cannot change administrative roles.
- Cannot manage Super Admin credentials.
- Cannot modify critical security settings.
- Cannot modify critical system configuration reserved for Super Admin.

## 3.2 Permission Implementation

Permissions must be enforced by the backend.

The frontend should hide or disable actions that the logged-in role is not authorized to perform.

However, frontend restrictions alone are insufficient. Every protected backend endpoint must independently verify the user's authentication and authorization.

V1 will use a fixed role-based permission model. A configurable permission builder is not required.

---

# 4. Authentication and Session Management

## 4.1 Admin Authentication

Administrative authentication must be completely separate from customer authentication.

Authentication method:

- Email and password.
- No Google SSO for administrators.
- No public registration.
- No customer authentication reuse.

## 4.2 Initial Super Admin Configuration

The initial Super Admin credentials must be configured through environment variables.

The application must not provide an initial Super Admin registration or account-creation page.

The initial administrative account must be provisioned through a secure setup process outside the public application interface.

Example environment configuration:

```env
ADMIN_SUPER_EMAIL=
ADMIN_SUPER_PASSWORD_HASH=
```

The password must be stored as a secure password hash, not plaintext.

The environment-based Super Admin identity must be handled securely and must not be exposed to client-side code.

## 4.3 Login

The login page must contain:

- Email field.
- Password field.
- Login button.
- Appropriate validation and error messages.

Requirements:

- Validate credentials on the server.
- Reject inactive administrative accounts.
- Apply login rate limiting.
- Avoid revealing whether an email address exists.
- Establish a secure authenticated session after successful login.

## 4.4 Sessions

Implement:

- Secure session handling.
- Session expiration.
- Logout functionality.
- Session invalidation on account deactivation.
- Secure cookie configuration.
- Server-side authentication checks.

Use secure, HTTP-only cookies where applicable.

Password recovery and additional authentication enhancements may be introduced later if operationally required.

---

# 5. Dashboard

## 5.1 Purpose

The dashboard is an operational overview of current business activities.

It must prioritize actionable information instead of advanced analytics.

## 5.2 Dashboard Widgets

Display:

1. Pending bookings.
2. Pending purchases.
3. Cancellation requests.
4. Custom requests awaiting action.
5. Recurring-order requests.
6. Low-stock products.
7. Recent operational activity.

## 5.3 Dashboard Behaviour

- Each operational count should link to its respective management screen.
- Relevant filters should be automatically applied when navigating from a dashboard widget.
- Recent activity should display the latest important administrative and operational changes.
- Dashboard information must reflect actual backend data.

## 5.4 Exclusions

Do not implement:

- Advanced analytics.
- Forecasting.
- Complex charts.
- Financial performance dashboards.
- Business intelligence features.

---

# 6. Customer Management

## 6.1 Purpose

Customer Management handles users registered through the ZetaAssist customer application.

It is separate from Admin User Management.

## 6.2 Customer Directory

Provide:

- Customer listing.
- Search by customer name, mobile number or email.
- Filtering by account status.
- Customer detail navigation.
- Pagination.

## 6.3 Customer Details

Display:

- Customer name.
- Mobile number.
- Email address, when available.
- Account status.
- Registration information.
- Saved addresses.
- Booking history.
- Purchase history.
- Recurring-order history.
- Custom request history.

## 6.4 Customer Account Management

Authorized administrators must be able to:

- View customer information.
- Activate customer accounts.
- Deactivate customer accounts.

Customer registration and initial account creation remain part of the customer application.

Customer account operations must not be confused with administrative account operations.

---

# 7. Admin User Management

## 7.1 Purpose

Admin User Management handles accounts that access the ZetaAssist Admin Panel.

This is a separate module from Customer Management.

## 7.2 Admin User Directory

Display:

- Admin name.
- Email address.
- Assigned role.
- Account status.
- Created date.
- Last login, when available.

Provide search, filtering and pagination.

## 7.3 Admin User Details and Editing

The Super Admin must be able to access an existing admin user's details and edit them through an Edit User screen.

Supported operations:

- Edit administrative user details.
- Update the user's password through the Edit User screen.
- Change the assigned role.
- Activate an account.
- Deactivate an account.

Password updates must use secure password hashing.

## 7.4 Account Creation Restrictions

- No public admin registration.
- No initial Super Admin account-creation page.
- No separate account creation page in the application.
- Initial Super Admin credentials are configured through environment variables.
- Administrative account provisioning must follow the secure setup process outside the application.

## 7.5 Permissions

Only the Super Admin can perform administrative account-management actions.

Operations Managers cannot create, edit, deactivate or change the roles of administrative users.

---

# 8. Booking Management

## 8.1 Purpose

Manage all service bookings generated through the customer application.

## 8.2 Booking Directory

Provide:

- Booking listing.
- Search by booking ID or customer information.
- Filter by booking status.
- Filter by service.
- Filter by date.
- Filter by store, where applicable.
- Pagination.

## 8.3 Booking Details

Display:

- Booking reference.
- Customer details.
- Selected service.
- Booking date.
- Preferred time.
- Customer address.
- Booking status.
- Booking creation date.
- Relevant customer notes.
- Administrative notes.
- Status history.

## 8.4 Booking Operations

Authorized administrators can:

- Confirm bookings.
- Reject bookings.
- Update booking progress.
- Reschedule bookings.
- Review cancellation requests.
- Approve or reject cancellation requests.
- Record rejection and cancellation reasons.
- Add internal notes.

## 8.5 Business Rules

- Preserve the existing customer application's booking behaviour.
- Some services may be confirmed instantly.
- Other services may require manual administrative review.
- Do not automatically confirm bookings that require manual review.
- Preserve previous preferred-time values when rescheduling.
- Cancellation requests must be separate from actual booking cancellation.
- Only valid status transitions should be permitted.
- Every important status change must be recorded in the audit history.

---

# 9. Purchase Management

## 9.1 Purpose

Manage purchases created through the customer application.

## 9.2 Purchase Directory

Provide:

- Purchase listing.
- Search by purchase reference.
- Search by customer.
- Filter by purchase status.
- Filter by payment status.
- Filter by date.
- Pagination.

## 9.3 Purchase Details

Display:

- Purchase reference.
- Customer details.
- Purchased products.
- Product quantities.
- Unit prices.
- Total amount.
- Delivery address.
- Preferred delivery slot.
- Payment information.
- Fulfilment status.
- Purchase creation date.
- Administrative notes.

## 9.4 Purchase Operations

Authorized administrators can:

- View purchase details.
- Update fulfilment status.
- Update offline payment status.
- Record payment method.
- Record payment reference.
- Record payment date.
- Process cancellation requests.
- Record manual refund status.
- Add internal notes.

## 9.5 Payment Management

V1 supports offline payments only.

Payment status must be maintained independently of fulfilment status.

The system must support recording:

- Payment amount.
- Payment method.
- Payment status.
- Payment date.
- Transaction/reference information, when available.
- Administrator responsible for the update.

Payment corrections must require a reason and be recorded in audit history.

Refunds are manual operations. The application only records refund status and relevant details; it does not initiate or process actual financial refunds.

## 9.6 Cancellation and Inventory Rules

- A cancellation request must not automatically cancel a purchase.
- Cancellation must be confirmed through the appropriate administrative workflow.
- Inventory must only be restored when the cancellation/return outcome confirms that the items should be returned to available stock.
- Avoid duplicate stock restoration.

---

# 10. Recurring Order Management

## 10.1 Purpose

Manage recurring product purchases created by customers.

## 10.2 Supported Schedules

Preserve the existing customer application schedules:

- Daily.
- Weekly.
- Monthly.

## 10.3 Recurring Order Details

Display:

- Customer information.
- Selected products.
- Quantities.
- Schedule.
- Start date.
- End date.
- Recurring order status.
- Delivery history.
- Related purchase records.

## 10.4 Administrative Operations

Authorized administrators can:

- View recurring orders.
- Review pause requests.
- Review resume requests.
- Review cancellation requests.
- Process applicable requests.
- View delivery history.
- Add internal notes.

## 10.5 Business Rules

- Preserve recurring order start and end dates.
- Prevent duplicate scheduled deliveries or purchases.
- Maintain delivery history.
- Pausing or cancelling a recurring order must not remove its historical records.
- Future scheduled processing must respect the recurring order's current status.

---

# 11. Custom Request Management

## 11.1 Purpose

Manage customer-submitted custom requests.

## 11.2 Request Directory

Provide:

- Request listing.
- Search by request reference.
- Search by customer.
- Filter by status.
- Filter by date.

## 11.3 Request Details

Display:

- Request reference.
- Customer information.
- Request description.
- Submission date.
- Current status.
- Administrative notes.
- Available communication history.

## 11.4 Operations

Authorized administrators can:

- Review requests.
- Update request status.
- Record quotations or proposed prices.
- Add internal notes.
- Record rejection reasons.
- Maintain available communication records.

No complex quotation or approval workflow is required in V1.

---

# 12. Delivery and Fulfilment Management

## 12.1 Purpose

Provide administrative control over the fulfilment and delivery stages of purchases.

## 12.2 Functionality

- View purchases requiring fulfilment.
- View delivery-related purchase information.
- Update fulfilment and delivery statuses.
- Record delivery notes.
- Record failed-delivery reasons.
- View relevant purchase and customer information.

## 12.3 Business Rules

- No separate delivery-agent application.
- No live delivery tracking.
- No real-time driver location monitoring.
- Delivery operations are managed through the Admin Panel.
- Preserve the existing delivery window of 6:00 AM to 8:00 PM.
- Preserve the existing perishable-product order cutoff of 8:30 PM.

The Admin Panel must use the existing customer backend's delivery and purchase business rules rather than introducing conflicting rules.

---

# 13. Store Management

## 13.1 Purpose

Manage the physical stores associated with ZetaAssist operations.

## 13.2 Store Directory

Provide:

- Store listing.
- Search by store name or code.
- Filter by active/inactive status.
- Pagination.

## 13.3 Store Details

Each store should support:

- Store name.
- Unique store code.
- Contact number.
- Email address.
- Address.
- Latitude.
- Longitude.
- Optional description.
- Active/inactive status.

## 13.4 Store Operations

Authorized administrators can:

- Create stores.
- Edit store details.
- Activate stores.
- Deactivate stores.
- Assign products to stores.
- Remove products from stores.
- Assign services to stores.
- Remove services from stores.

## 13.5 Store Mapping Rules

For V1:

- Store assignments control product and service availability only.
- Product pricing remains global.
- Inventory remains global.
- A product or service can be assigned to multiple stores.
- Duplicate assignments must be prevented.
- Deactivated stores must not be offered as active operating locations.

## 13.6 Future Compatibility

Do not implement customer-to-store mapping in V1.

The data model should allow future expansion to customer-store relationships and priority-based assignment without requiring an unnecessary redesign of the current store structure.

Store-specific pricing and inventory are also deferred.

---

# 14. Product Category Management

## 14.1 Functionality

Authorized administrators can:

- Create product categories.
- Edit product categories.
- Activate/deactivate categories.
- Manage category names.
- Manage category descriptions.
- Manage category images where applicable.
- Configure display order.

## 14.2 Business Rules

- Prevent invalid or duplicate category records.
- Do not expose inactive categories through customer-facing APIs.
- Preserve category relationships with existing products.

---

# 15. Product Management

## 15.1 Purpose

Manage the product catalogue displayed in the customer application.

## 15.2 Product Information

Support:

- Product name.
- Product description.
- Product image.
- Product category.
- Product price.
- Unit type.
- Quantity-related information.
- Availability.
- Active/inactive status.
- Optional inventory tracking.
- Low-stock threshold when tracking is enabled.

Preserve existing fixed-unit and quantity-based product behaviour.

## 15.3 Product Operations

Authorized administrators can:

- Create products.
- Edit products.
- Activate/deactivate products.
- Change prices.
- Assign categories.
- Manage product images.
- Configure availability.
- Assign products to stores.
- Remove products from stores.

## 15.4 Product Visibility

- Only active and published products should be exposed through customer-facing APIs.
- Out-of-stock products should follow the existing customer application visibility behaviour.
- Inactive products must not be available for new customer purchases.

---

# 16. Service Category Management

## 16.1 Functionality

Authorized administrators can:

- Create service categories.
- Edit service categories.
- Activate/deactivate categories.
- Manage category descriptions.
- Manage category images where applicable.
- Configure display order.

Inactive categories must not be exposed through customer-facing APIs.

---

# 17. Service Management

## 17.1 Purpose

Manage services displayed in the ZetaAssist customer application.

## 17.2 Service Information

Support:

- Service name.
- Service description.
- Service image.
- Service category.
- Service price.
- Duration.
- Availability.
- Active/inactive status.
- Booking confirmation behaviour, where supported.
- Store assignments.

## 17.3 Service Operations

Authorized administrators can:

- Create services.
- Edit services.
- Activate/deactivate services.
- Change pricing.
- Configure duration.
- Assign categories.
- Manage service images.
- Configure availability.
- Assign services to stores.
- Remove services from stores.

## 17.4 Booking Compatibility

Service configuration must preserve the existing distinction between:

- Services that support instant confirmation.
- Services that require manual administrative confirmation.

---

# 18. Inventory Management

## 18.1 Purpose

Provide basic stock management for products that require inventory tracking.

## 18.2 Optional Inventory Tracking

Inventory tracking must be configurable individually for each product.

When tracking is enabled, support:

- Available stock quantity.
- Low-stock threshold.
- Manual stock adjustment.
- Stock adjustment history.

When tracking is disabled, the product must not be blocked by stock availability rules.

## 18.3 Stock Operations

Authorized administrators can:

- View inventory.
- Adjust stock quantities.
- Record stock additions.
- Record stock reductions.
- Add adjustment reasons.
- View stock adjustment history.
- Identify low-stock products.

## 18.4 Business Rules

1. Products with inventory tracking disabled must not be restricted by stock quantity.
2. Products with tracked stock reaching zero must automatically become unavailable for new purchases.
3. Products below their configured low-stock threshold must appear in low-stock alerts.
4. Negative stock must not be allowed.
5. Manual product deactivation must remain independent of inventory availability.
6. Restocking must not automatically reactivate a manually deactivated product.
7. Cancelled purchases must restore stock only when the applicable cancellation/return outcome confirms the stock is reusable.
8. Stock changes must be recorded in audit history.

Inventory adjustments and purchase-related stock operations must use server-side validation and transactional database operations where necessary to prevent inconsistent stock values.

---

# 19. Homepage and Banner Management

## 19.1 Purpose

Manage promotional content displayed in the customer application.

## 19.2 Banner Information

Support:

- Banner title.
- Banner description.
- Banner image.
- Destination/action.
- Display order.
- Start date.
- End date.
- Publication status.

## 19.3 Operations

Authorized administrators can:

- Create banners.
- Edit banners.
- Upload banner images.
- Configure banner destinations.
- Change display order.
- Publish banners.
- Unpublish banners.
- Schedule banners where supported.

## 19.4 Business Rules

- Only published and currently valid banners should be returned by customer-facing APIs.
- Unpublished banners must not be displayed in the customer application.
- Expired banners must not be treated as currently active.

---

# 20. Offers and Promotions Management

## 20.1 Purpose

Manage offers displayed to customers.

## 20.2 Offer Information

Support:

- Offer name.
- Description.
- Offer image, where applicable.
- Offer validity period.
- Eligibility information.
- Applicable products or services, where supported.
- Active/inactive status.

## 20.3 Operations

Authorized administrators can:

- Create offers.
- Edit offers.
- Activate/deactivate offers.
- Configure validity periods.
- Configure applicable products or services.
- View offer details.

## 20.4 Business Rules

- Only active and valid offers should be exposed to customers.
- Expired or inactive offers must not be returned as active promotions.
- Offer eligibility and application must be validated by the backend.

---

# 21. Notification Management

## 21.1 Purpose

Allow administrators to send manual notifications to customers.

## 21.2 Functionality

Support:

- Notification title.
- Notification message.
- Target audience.
- Notification creation date.
- Notification history.

## 21.3 Target Audience

Administrators can send notifications to:

- All customers.
- Selected customers.

## 21.4 Notification History

Display previously created notifications and available delivery information.

The application should use the existing notification infrastructure wherever possible.

## 21.5 Business Rules

- Manual notifications must be authorized.
- Target customer selection must be validated.
- Notification history should be retained.
- Existing automatic transactional notifications must continue to be triggered by their respective backend workflows.

Do not require administrators to manually send transactional notifications after every booking or purchase action.

---

# 22. FAQ and Contact Information Management

## 22.1 FAQ Management

Authorized administrators can:

- Create FAQ entries.
- Edit FAQ entries.
- Delete or deactivate FAQ entries.
- Configure question and answer content.
- Configure display order.
- Publish or unpublish entries.

## 22.2 Contact Information

Provide basic management of customer-facing contact information, including:

- Contact phone number.
- Contact email address.
- Relevant support information.

Only published information should be exposed to the customer application.

---

# 23. Media Management

## 23.1 Purpose

Provide a basic mechanism to upload, select and reuse media assets.

## 23.2 Functionality

- Upload images.
- Select previously uploaded images.
- Reuse media across banners, products, services and offers.
- Store media references in the database.

## 23.3 Requirements

- Validate supported file types.
- Apply reasonable file-size restrictions.
- Store actual files using the configured asset-storage mechanism.
- Store file metadata and references in PostgreSQL.
- Prevent unauthorized uploads.
- Avoid duplicate uploads when an existing asset can be reused.

The media implementation should remain compatible with the existing backend asset-delivery architecture.

---

# 24. Reports

## 24.1 Purpose

Provide basic operational reporting.

## 24.2 Required Reports

1. Booking reports.
2. Purchase reports.
3. Payment reports.
4. Recurring-order reports.
5. Inventory reports.
6. Custom-request reports.
7. Fulfilment reports.

## 24.3 Common Functionality

Reports should support:

- Date-range filtering.
- Relevant status filters.
- Search where applicable.
- Pagination for large result sets.
- CSV export.

## 24.4 Exclusions

Do not implement:

- Accounting reports.
- Tax reports.
- Profit and loss statements.
- Financial forecasting.
- Advanced analytics.
- Complex business intelligence dashboards.

Report data must be generated from actual database records. Financial and operational figures must not be estimated or fabricated.

---

# 25. Audit Logs

## 25.1 Purpose

Maintain a record of important administrative actions for accountability and troubleshooting.

## 25.2 Actions to Record

At minimum:

- Admin login and logout events.
- Admin account changes.
- Role changes.
- Account activation/deactivation.
- Password updates.
- Booking status changes.
- Purchase status changes.
- Payment updates and corrections.
- Cancellation decisions.
- Recurring-order changes.
- Inventory adjustments.
- Product and service changes.
- Store changes and assignments.
- Banner and offer publication changes.
- Notification creation.
- Important system setting changes.

## 25.3 Audit Record Information

Each record should capture:

- Acting administrator.
- Action performed.
- Affected module.
- Affected record identifier.
- Timestamp.
- Previous values, where applicable.
- Updated values, where applicable.
- Reason or remarks, where relevant.

## 25.4 Access and Integrity

- Both administrative roles can view audit logs.
- Audit logs must not be editable or deletable through the normal application interface.
- Sensitive credentials, password values and secrets must never be stored in audit logs.
- Audit information must be recorded server-side.

---

# 26. Basic System Settings

Provide a basic settings area for operational configuration that is required by V1.

Examples include:

- Relevant delivery configuration.
- Basic operational settings.
- Applicable customer-facing configuration.

Critical settings must be restricted to the Super Admin.

Do not implement a general-purpose configuration engine or unnecessary advanced settings framework.

Existing business rules should remain the source of truth unless an explicitly supported setting is introduced.

---

# 27. Global Application Requirements

## 27.1 Search and Filtering

Management modules should provide relevant search and filters.

Search should support appropriate identifiers and customer information.

Filters should reflect the data and statuses available in each module.

## 27.2 Pagination

Use server-side pagination for large datasets.

Avoid loading entire database tables into the browser.

## 27.3 Forms and Validation

- Validate required fields.
- Validate data types and formats.
- Display clear validation errors.
- Prevent duplicate records where uniqueness is required.
- Perform all important validation on the server.
- Prevent invalid business-state transitions.

## 27.4 Confirmation

Require confirmation for destructive or high-impact actions, such as:

- Deactivating accounts.
- Rejecting bookings.
- Cancelling purchases.
- Deactivating products or services.
- Adjusting stock.
- Publishing or unpublishing important content.

## 27.5 Loading and Error States

Provide appropriate:

- Loading indicators.
- Empty states.
- Success messages.
- Error messages.
- Retry behaviour where applicable.

The interface must not silently fail when an API request is unsuccessful.

---

# 28. Technical Architecture

## 28.1 Application Structure

The Admin Panel must be implemented as a single Next.js application.

Technology stack:

| Layer | Technology |
|---|---|
| Frontend | Next.js |
| Backend | Next.js Route Handlers / API |
| Language | TypeScript |
| Styling | Tailwind CSS |
| Database | PostgreSQL |
| ORM | Prisma |
| Authentication | Separate Admin Authentication |
| Development Environment | Google AI Studio |

Do not create a separate React/Vite frontend application.

## 28.2 Repository Structure

The Admin Panel will have its own repository, separate from the existing customer backend repository.

The Admin repository contains:

- Next.js frontend.
- Next.js backend APIs.
- Admin authentication.
- Admin business logic.
- Admin Prisma schema.
- Admin-specific services and utilities.

The existing customer backend remains in its existing repository.

## 28.3 Database Architecture

Both applications will use the same PostgreSQL database.

- Customer backend retains its own Prisma schema.
- Admin application maintains its own Prisma schema.
- Shared database models must remain structurally consistent.
- Shared table names, column names, types, relationships and enums must match.
- Avoid introducing conflicting definitions.
- Do not create duplicate business records when existing customer records can be reused.

The two Prisma schemas must be maintained carefully because they are separate files in separate repositories.

## 28.4 Migration Management

Database migration ownership must be coordinated.

For the initial V1 implementation:

- The existing customer backend is the proposed primary migration owner.
- Admin development must not independently apply conflicting migrations.
- Admin-specific database changes must be coordinated with the migration owner.
- Shared schema modifications must be reviewed for customer application compatibility.
- Avoid destructive changes to existing customer tables.

This migration arrangement must remain practical for the separate development environments.

## 28.5 API Architecture

Admin APIs must use a separate namespace.

Example:

`/api/v1/admin/...`

The existing customer APIs retain their existing namespace:

`/api/v1/...`

Examples of Admin API routes:

```text
/api/v1/admin/auth/login
/api/v1/admin/auth/logout

/api/v1/admin/dashboard

/api/v1/admin/customers
/api/v1/admin/users

/api/v1/admin/bookings
/api/v1/admin/purchases
/api/v1/admin/recurring-orders
/api/v1/admin/custom-requests

/api/v1/admin/stores
/api/v1/admin/products
/api/v1/admin/services
/api/v1/admin/inventory

/api/v1/admin/banners
/api/v1/admin/offers
/api/v1/admin/notifications
/api/v1/admin/faqs

/api/v1/admin/reports
/api/v1/admin/audit-logs
/api/v1/admin/settings
```

These are representative API namespaces. Individual endpoints and methods should be organized according to the actual module operations.

## 28.6 Backend Responsibilities

The backend must handle:

- Authentication.
- Authorization.
- Request validation.
- Business rules.
- Database operations.
- Status transitions.
- Inventory calculations.
- Payment-status updates.
- Audit logging.
- Customer-facing content publication.
- Error handling.

The frontend must never connect directly to PostgreSQL.

## 28.7 Shared Business Logic

The Admin Panel must respect the existing customer application's business rules.

Where backend changes are necessary, modify the APIs and business logic in a controlled manner.

Avoid maintaining conflicting implementations of the same business rules across customer and admin systems.

The Admin application must not break existing customer functionality.

## 28.8 Environment Configuration

Sensitive configuration must remain server-side.

Examples:

```env
DATABASE_URL=

ADMIN_SUPER_EMAIL=
ADMIN_SUPER_PASSWORD_HASH=

SESSION_SECRET=
```

Additional environment variables may be introduced as required by the existing project architecture.

Never expose database credentials, authentication secrets or administrative password hashes to client-side code.

---

# 29. Security Requirements

The application must implement the following minimum security controls:

1. Secure password hashing.
2. Server-side authentication.
3. Server-side role authorization.
4. Secure session handling.
5. Session expiration.
6. Login rate limiting.
7. Input validation.
8. Protection against unauthorized database operations.
9. Secure environment variable handling.
10. Audit logging for sensitive administrative actions.
11. Session invalidation for deactivated accounts.
12. Safe error handling that does not expose sensitive implementation details.

Administrative endpoints must reject unauthorized requests regardless of the frontend state.

---

# 30. Integration Requirements

## 30.1 Customer Application Integration

The Admin Panel must integrate with the existing ZetaAssist customer application through the shared backend database and appropriate APIs.

It must support:

- Customer data visibility.
- Booking management.
- Purchase management.
- Recurring-order management.
- Product catalogue management.
- Service catalogue management.
- Store assignments.
- Inventory management.
- Offers and promotions.
- Homepage content.
- Notifications.
- FAQ and contact information.

## 30.2 Customer API Compatibility

Existing customer APIs must remain functional.

When administrative changes affect customer-facing data, the relevant customer APIs must return the correct updated information.

Examples:

- Newly published products must become available through customer APIs.
- Deactivated products must no longer be available for new purchases.
- Published banners must be available to the customer homepage.
- Updated offers must reflect their validity and active status.
- Updated service information must be reflected in the customer application.

## 30.3 Integration Validation

Verify that administrative operations do not introduce inconsistent data or break existing customer workflows.

---

# 31. Performance and Reliability

The V1 application should remain responsive under normal operational usage.

Requirements:

- Use server-side pagination for large datasets.
- Optimize database queries.
- Avoid unnecessary repeated API requests.
- Use appropriate database indexes for frequently searched fields.
- Use database transactions for multi-step operations requiring consistency.
- Prevent duplicate submissions where they could create duplicate bookings, purchases or stock movements.
- Handle API failures gracefully.
- Maintain consistent database state after failed operations.

Advanced caching and distributed infrastructure are not required solely for V1.

---

# 32. Testing and Quality Assurance

## 32.1 Authentication Testing

Verify:

- Successful login.
- Invalid login rejection.
- Inactive account rejection.
- Session expiration.
- Logout.
- Role-based access.
- Unauthorized API rejection.

## 32.2 Module Testing

Test the major create, view, update and status-management operations for each applicable module.

## 32.3 Business Rule Testing

Verify:

- Booking status transitions.
- Cancellation handling.
- Purchase fulfilment updates.
- Payment-status updates.
- Recurring-order processing.
- Store product/service assignments.
- Inventory tracking.
- Out-of-stock behaviour.
- Stock restoration conditions.
- Content publication rules.
- Notification targeting.
- Audit log creation.

## 32.4 Integration Testing

Verify:

- Shared PostgreSQL data access.
- Admin API functionality.
- Customer API compatibility.
- Customer-facing content updates.
- Existing customer application functionality after database or backend changes.

## 32.5 Acceptance Criteria

The application is ready for V1 deployment when:

1. Authorized administrators can log in securely.
2. Role restrictions work on both frontend and backend.
3. All included modules support their required operational workflows.
4. Shared customer data is accessible and consistent.
5. Booking and purchase workflows function correctly.
6. Inventory rules prevent invalid stock operations.
7. Store assignments work according to V1 availability-only rules.
8. Published content is correctly exposed to customer APIs.
9. Reports return accurate operational data.
10. Important administrative actions are recorded in audit logs.
11. The existing customer application remains functional.
12. No critical or high-severity issues remain unresolved.

---

# 33. Future Enhancements

The following are intentionally excluded from V1 and may be considered after the base application is operational:

- Customer-to-store mapping.
- Store priority assignment.
- Store-specific pricing.
- Store-specific inventory.
- Advanced store operations.
- Delivery-agent portal.
- Live delivery tracking.
- Online payments.
- Automated refunds.
- Advanced reports and analytics.
- Automated customer communication workflows.
- More advanced admin account lifecycle management.
- Additional security enhancements.
- Advanced notification delivery analytics.

Future enhancements must be evaluated based on actual operational requirements rather than introduced pre-emptively.

---

# 34. Final Implementation Direction

The development team must prioritize a complete, working administrative application over unnecessary architectural complexity.

The implementation should:

- Use one Next.js application for both frontend and backend.
- Maintain a separate Admin repository.
- Use the existing PostgreSQL database.
- Maintain a separate Admin Prisma schema.
- Coordinate database migrations.
- Preserve existing customer application functionality.
- Implement the two defined administrative roles.
- Keep Customer Management and Admin User Management separate.
- Follow the approved V1 module scope.
- Implement only the business rules required for reliable operations.
- Defer all explicitly excluded functionality.

**Final Objective:** Deliver a stable, secure and practical ZetaAssist Admin Panel that enables the business to manage its customer platform and day-to-day operations without unnecessary complexity.

---