# ZetaAssist — Phase 2 Admin Panel Instructions

**Project:** ZetaAssist  
**Phase:** Phase 2 — Store Ecosystem  
**Track:** Admin Panel  
**Document Type:** Persistent AI Agent Instructions  
**Status:** Active

---

## 1. Purpose

Phase 2 introduces a store ecosystem into the existing ZetaAssist platform.

The Admin Panel is the operational control centre for this ecosystem. It is responsible for onboarding physical stores, assigning pre-printed QR codes, mapping products and services, maintaining store-specific pricing and availability, activating stores, and supporting internal order operations.

This phase must extend the existing ZetaAssist architecture rather than introduce an independent application or duplicate business logic.

The implementation must be practical, maintainable, secure and production-oriented. Avoid unnecessary abstractions and over-engineering.

## 2. Project Architecture

The existing architecture must be inspected before implementation.

The intended architecture is:

- One shared backend.
- One shared database.
- One set of business rules and APIs.
- Admin Panel and Customer App consume the same backend.
- Store-specific information is managed centrally through the Admin Panel.

Do not introduce a separate backend or database for the Admin Panel.

Do not duplicate pricing, product-matching, store-eligibility or order-processing logic in the frontend.

The backend remains the authoritative source for business rules and data validation.

### Existing project boundaries

The known repositories are:

- Backend: `D:\Projects\ZetaAssist\backend`
- Customer App: `D:\Projects\ZetaAssist\customer`

The Admin Panel repository and its technology stack must be discovered during the initial assessment. Do not assume its location or framework.

### Backend modification policy

The existing backend was previously audited and its initial implementation was considered complete.

Phase 2 requires new backend capabilities, but modifications must be restricted to approved Phase 2 requirements.

- Do not unnecessarily refactor existing modules.
- Preserve existing API contracts and response conventions.
- Preserve existing authentication and authorization behaviour.
- Reuse existing models and services where appropriate.
- Avoid breaking existing customer application functionality.
- Do not modify unrelated backend modules.
- Clearly identify database migrations and API changes.
- Never modify the Customer App as part of an Admin Panel-only implementation stage unless explicitly authorized.

## 3. Scope of the Admin Panel

The Admin Panel implementation includes:

1. Store Management
2. QR Code Management
3. Store Product Management
4. Store Service Management
5. Master Product Catalogue Management
6. Master Service Catalogue Management
7. Store Pricing and Availability
8. Store Terms and Conditions
9. Store Activation and Deactivation
10. Internal Order and Sourcing Operations

Billing, invoicing, automated merchant settlements, payment gateways and a dedicated store application are outside the current scope.

## 4. Core Business Concepts

### 4.1 Physical Store

A Store represents one physical business location.

If the same business operates multiple branches, each physical location must be represented as a separate Store.

For example:

- Sri Murugan Stores — Gandhipuram
- Sri Murugan Stores — RS Puram

Each location has its own store identity, QR assignment, product/service offerings, prices and availability.

### 4.2 Master Product

A Master Product is a globally maintained product definition.

Stores cannot create independent products or modify the global product identity through store mapping.

An administrator may create a new Master Product when an appropriate product does not exist.

Before creating a product, the Admin Panel must support searching the existing master catalogue to reduce duplicates.

Product identity should account for relevant attributes such as:

- Product name
- Category
- Brand
- Variant
- Unit
- Pack size or quantity
- Applicable MRP
- Images
- Other relevant product attributes

### 4.3 Store Product Offering

A Store Product Offering represents a Master Product that a particular Store offers.

It must support:

- Store reference
- Master product reference
- Store-specific selling price
- Availability
- Relevant product-specific offering attributes
- Creation and modification timestamps
- Last-updated information

A single Master Product may have multiple Store Product Offerings.

Do not duplicate Master Product records to represent different stores.

### 4.4 Master Service

A Master Service is a globally maintained service definition.

Similar service names must not automatically be considered identical.

Service matching must consider:

- Scope
- Inclusions
- Exclusions
- Duration, where relevant
- Conditions
- Other important service characteristics

### 4.5 Store Service Offering

A Store Service Offering represents a Master Service offered by a particular Store.

It must support store-specific pricing, availability and service scope/configuration where appropriate.

A single Master Service may have multiple Store Service Offerings.

## 5. QR Code Management

ZetaAssist will use pre-printed QR codes for store onboarding.

Each QR code must be generated or registered in the system before it is physically printed.

The QR code must contain a secure, unique identifier or token. Do not expose sequential database IDs or sensitive internal information in publicly scannable QR codes.

### QR lifecycle

The supported states are:

- Available
- Assigned
- Active
- Revoked

Expected behaviour:

- Available QR codes can be assigned to a new Store.
- Assigned QR codes are linked to a Store.
- Active QR codes can be scanned by customers.
- Revoked QR codes must no longer establish new customer memberships.
- QR codes must not be assigned to multiple Stores simultaneously.
- Replacing a compromised or damaged QR code must be supported.
- QR assignment and revocation must be auditable.

The Admin Panel must support scanning an available pre-printed QR code during store onboarding.

Do not assume that QR generation and QR assignment are the same operation.

## 6. Store Onboarding Workflow

The intended workflow is:

1. Administrator scans an available pre-printed QR code.
2. System validates the QR code.
3. Administrator enters minimum Store details.
4. Administrator maps available products.
5. Administrator configures store-specific product prices and availability.
6. Administrator maps available services.
7. Administrator configures service-specific prices and offering details.
8. Administrator confirms the relevant operational details.
9. Store owner reviews and accepts the applicable Terms and Conditions.
10. System records acceptance evidence.
11. System performs mandatory activation checks.
12. Store becomes Active.

### Minimum Store information

The exact required fields must be determined after inspecting the existing schema and operational requirements.

Expected information includes:

- Store name
- Area or branch identifier
- Owner/authorized contact name
- Contact number
- Store address
- Physical location coordinates, if supported by the existing architecture
- Store type/category
- Applicable business registration information

Do not invent mandatory fields without explaining their purpose.

### Store terms acceptance

The system must retain:

- Store reference
- Authorized person's identity
- Agreement version
- Acceptance timestamp
- Acceptance method
- Relevant verification evidence, where supported

A store must not become Active without the mandatory onboarding and agreement conditions being satisfied.

## 7. Product Mapping and Pricing

### Product mapping

Administrators must be able to:

- Search the Master Product Catalogue.
- View product details.
- Map an existing product to a Store.
- Configure its store-specific selling price.
- Configure availability.
- Edit or remove the store offering.
- Identify whether a product is already mapped to that Store.

Prevent duplicate Store Product Offerings for the same Store and Master Product unless the existing domain model explicitly supports distinct variants or offering configurations.

### Product creation

When a suitable Master Product does not exist:

- Allow an authorized administrator to create a Master Product.
- Require duplicate search before creation.
- Validate mandatory product attributes.
- Keep global product data separate from store-specific offering data.

### MRP validation

Where MRP is applicable:

- A Store Product Offering must not be published when its selling price exceeds the applicable MRP.
- Reject invalid price updates.
- Do not silently modify the administrator's entered price.
- Explain why an offering is blocked.
- Products without applicable MRP must be represented explicitly rather than assigned an artificial MRP.

The backend must enforce this validation. Frontend validation is supplementary only.

### Pricing rules

The platform pricing rules are:

- Connected-store offering: customer-facing price uses the actual store selling price.
- Non-connected-store offering: customer-facing price includes a 5% markup, subject to applicable MRP.
- Offers with base prices above applicable MRP are blocked.

The Admin Panel must not independently implement customer membership-based price calculations.

The backend is responsible for resolving customer-specific prices.

Administrators should be able to see the store's base selling price and understand the applicable offer configuration.

Do not introduce a configurable markup interface unless explicitly approved.

## 8. Store Availability and Price Management

Since there is no Store App in the current scope, ZetaAssist administrators maintain store prices and availability manually.

The Admin Panel must support:

- Updating product prices.
- Updating product availability.
- Temporarily disabling a Store.
- Temporarily disabling an individual Store Product Offering.
- Reactivating a disabled Store or offering.
- Reviewing previous price changes.
- Identifying the last update time.

Recommended offering states:

- Available
- Unavailable
- Temporarily Disabled

Maintain an audit history containing:

- Previous value
- New value
- Administrator
- Change timestamp

Do not introduce automatic stock synchronization or complex inventory management.

## 9. Service Mapping

The Admin Panel must support:

- Searching the Master Service Catalogue.
- Mapping services to Stores.
- Configuring store-specific service prices.
- Maintaining scope and offering details.
- Updating availability.
- Removing or disabling service offerings.

Do not merge services merely because their names match.

## 10. Internal Order and Sourcing Operations

ZetaAssist receives and processes customer orders internally.

Stores do not receive or process customer orders through a Store App.

The Admin Panel must eventually support:

- Viewing incoming purchases and bookings.
- Identifying the selected source Store.
- Viewing relevant product/service offering information.
- Identifying unavailable or temporarily closed source Stores.
- Selecting an eligible alternative Store.
- Recording source changes.
- Updating order processing and sourcing statuses.

Alternative sourcing must not silently increase the amount accepted by the customer.

If an alternative source changes the customer-facing price, the customer approval workflow must be respected.

Preserve the original source, updated source and relevant price snapshots for auditability.

## 11. Security and Authorization

All Admin Panel operations must be protected by backend authorization.

Do not rely on frontend route protection alone.

Inspect the existing authentication and authorization architecture before implementing role or permission changes.

At minimum:

- Only authorized administrators can onboard Stores.
- Only authorized administrators can manage QR assignments.
- Only authorized administrators can create Master Products or Master Services.
- Only authorized administrators can change store prices and availability.
- Store activation and agreement management must be protected.
- Customer-facing endpoints must never expose administrative operations.
- Validate all input on the backend.
- Prevent unauthorized cross-customer or cross-store data access.

Do not invent a new authentication mechanism if the existing system already provides one.

## 12. UI/UX Standards

The Admin Panel must feel like a professional operational dashboard.

Requirements:

- Consistent layout and navigation.
- Clear information hierarchy.
- Responsive design appropriate to the existing technology.
- Reusable components.
- Consistent loading, empty, error and success states.
- Confirmation for destructive actions.
- Useful validation messages.
- Search, filters and pagination for large catalogues.
- Clear status indicators.
- Minimal unnecessary clicks for repetitive onboarding tasks.

Prioritize fast store onboarding and efficient product mapping.

Inspect the existing design system and component library before introducing new UI patterns.

Do not replace existing visual foundations without a clear reason and approval.

## 13. Technical Implementation Standards

- Follow the existing repository's conventions.
- Reuse existing libraries and components.
- Use typed models and validated API requests.
- Handle loading, error and empty states.
- Avoid duplicated business logic.
- Avoid hardcoded API URLs and business rules.
- Use environment configuration appropriately.
- Maintain secure handling of credentials and tokens.
- Add appropriate unit, integration and UI tests.
- Use database migrations for schema changes.
- Preserve backwards compatibility where practical.
- Document new APIs and significant architectural decisions.

Do not introduce additional infrastructure, services or dependencies without explaining why they are needed.

## 14. Explicitly Out of Scope

The following are not part of the current Phase 2 Admin Panel implementation:

- Store-facing application.
- Store owner dashboard.
- Store-side order acceptance.
- Automatic inventory synchronization.
- Automated merchant settlements.
- Invoice generation.
- Billing management.
- Payment gateway integration.
- Automated GST/TCS calculation.
- Advanced delivery geofencing.
- AI-based product matching.
- Advanced merchant analytics.

Do not implement these features unless explicitly authorized.

## 15. Food Product Handling

Meat and other food products are part of the intended product catalogue.

Do not remove food product support from the technical architecture or redesign the catalogue to exclude it.

However, public activation and production transaction enablement are separate decisions.

The system should support administrative control over product/category publication and availability so that categories can be enabled or disabled without code changes where practical.

Do not hardcode food-product restrictions into the general product model.

## 16. Implementation Workflow

Work in explicitly approved stages.

For every stage:

1. Read this instruction file.
2. Inspect the relevant existing implementation.
3. Identify the exact scope.
4. Prepare an implementation plan when required.
5. Implement only the approved scope.
6. Run appropriate validation.
7. Review changed files.
8. Report results and outstanding issues.
9. Wait for explicit approval before starting the next stage.

Never silently proceed to the next stage.

### Completion reports must include

- Summary of work completed.
- Files created or modified.
- Database/schema changes.
- APIs added or changed.
- Tests executed and results.
- Build/analyzer results where applicable.
- Known limitations.
- Outstanding issues.
- Confirmation that unrelated functionality was not modified.

## 17. Critical Rules

- Do not assume existing architecture; inspect it.
- Do not create duplicate products or services.
- Do not duplicate backend business logic in the frontend.
- Do not modify unrelated modules.
- Do not implement deferred features.
- Do not bypass backend authorization.
- Do not silently change customer-facing prices.
- Do not silently activate invalid store offerings.
- Do not claim a feature works without validation.
- Do not use mocked tests as proof of live end-to-end integration.
- Do not modify the Customer App during an Admin Panel-only stage without explicit approval.
- Do not begin implementation during an assessment-only stage.

**The existing ZetaAssist architecture and approved business requirements take precedence over assumptions made by the AI agent.**