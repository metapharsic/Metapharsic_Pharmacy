# Documentation Index
**Metapharsic PharmaCare — Enterprise Pharmacy Management System**
*Last Updated: December 21, 2026*

---

This folder contains all documentation for Metapharsic PharmaCare organized by category. See [GAP_ANALYSIS.md](GAP_ANALYSIS.md) for the latest codebase-to-documentation reconciliation report.

---

## 📋 1. Project & Requirements Documentation

| File | Description |
|---|---|
| [Project_Requirements_SRS.md](Project_Requirements_SRS.md) | Software Requirements Specification — functional & non-functional requirements |
| [Project_Requirements_BRD.md](Project_Requirements_BRD.md) | Business Requirements Document |
| [Use_Case_Documents.md](Use_Case_Documents.md) | Actor-based use case scenarios (pharmacist, nurse, admin, supplier) |
| [User_Stories_Product_Backlog.md](User_Stories_Product_Backlog.md) | Agile user stories and product backlog |
| [Scope_Statement.md](Scope_Statement.md) | Project scope — in scope and out of scope |
| [Stakeholder_Analysis.md](Stakeholder_Analysis.md) | Stakeholder identification and analysis |
| [GAP_ANALYSIS.md](GAP_ANALYSIS.md) | Live codebase vs. documentation gap analysis (Dec 2026) |
| [Project_Requirement/SaaS_Design_and_Roadmap.md](Project_Requirement/SaaS_Design_and_Roadmap.md) | Multi-app SaaS design, gaps (G1–G12) and phased roadmap for IN/OM/BH/SA (Dec 21, 2026) |

---

## 🏛️ 2. Regulatory & Compliance Documentation

| File | Description |
|---|---|
| [HIPAA_Compliance_Documentation.md](HIPAA_Compliance_Documentation.md) | HIPAA compliance notes for patient-linked data |
| [FDA_21CFR_Part11_Compliance_Notes.md](FDA_21CFR_Part11_Compliance_Notes.md) | FDA electronic records and signatures compliance |
| [Data_Privacy_Policy.md](Data_Privacy_Policy.md) | GDPR / DPDP Act data privacy policy |
| [Audit_Trail_Policy.md](Audit_Trail_Policy.md) | Audit trail requirements for controlled substances and expiry tracking |
| [SOPs_Inventory_Handling.md](SOPs_Inventory_Handling.md) | Standard Operating Procedures for inventory handling |
| [Drug_Scheduling_Compliance.md](Drug_Scheduling_Compliance.md) | Narcotics, controlled substances tracking rules (Schedule H, H1, X) |

---

## 🏗️ 3. System Design Documentation

| File | Description |
|---|---|
| [System_Architecture_HLD.md](System_Architecture_HLD.md) | High-Level Design — system architecture overview |
| [Low_Level_Design_LLD.md](Low_Level_Design_LLD.md) | Low-Level Design — module-level design details |
| [Database_Design_ER_Diagrams.md](Database_Design_ER_Diagrams.md) | Database schema: medicines, batches, suppliers, expiry |
| [API_Documentation.md](API_Documentation.md) | REST API spec — endpoints, request/response, auth |
| [Data_Flow_Diagrams_DFD.md](Data_Flow_Diagrams_DFD.md) | Data Flow Diagrams (Level 0, 1, 2) |
| [UML_Diagrams.md](UML_Diagrams.md) | UML class, sequence, and activity diagrams |
| [Integration_Design_Document.md](Integration_Design_Document.md) | EHR/EMR, billing, supplier APIs, barcode/RFID integrations |

---

## 📦 4. Functional Module Documentation

| File | Description |
|---|---|
| [Stock_Management_Module.md](Stock_Management_Module.md) | Receiving, issuing, adjustments, FEFO |
| [Batch_Expiry_Tracking.md](Batch_Expiry_Tracking.md) | Batch tracking, expiry alerts, expired stock handling |
| [Barcode_RFID_Scanning_Specification.md](Barcode_RFID_Scanning_Specification.md) | GS1 barcode and RFID scanning specification |
| [Reorder_Level_Alerts.md](Reorder_Level_Alerts.md) | Reorder levels, alert types, auto-reorder |
| [Supplier_Procurement_Module.md](Supplier_Procurement_Module.md) | Supplier management, PO lifecycle, GRN, 3-way matching |
| [Returns_Recall_Management.md](Returns_Recall_Management.md) | Patient returns, supplier returns, drug recall process |
| [Cold_Chain_Storage_Monitoring.md](Cold_Chain_Storage_Monitoring.md) | Temperature-sensitive drug monitoring, cold chain breach handling |

---

## 🔐 5. Security Documentation

| File | Description |
|---|---|
| [Security_Architecture_Document.md](Security_Architecture_Document.md) | Authentication, authorization, network security |
| [RBAC_Matrix.md](RBAC_Matrix.md) | Role-Based Access Control permissions matrix |
| [Data_Encryption_Standards.md](Data_Encryption_Standards.md) | Encryption at rest and in transit |
| [Incident_Response_Plan.md](Incident_Response_Plan.md) | Security incident detection, response, and recovery |
| [Penetration_Testing_Reports.md](Penetration_Testing_Reports.md) | Pentest schedule, methodology, and findings log |
| [Backup_Disaster_Recovery_Plan.md](Backup_Disaster_Recovery_Plan.md) | Backup strategy and disaster recovery procedures |

---

## 🧪 6. Testing Documentation

| File | Description |
|---|---|
| [Test_Plan.md](Test_Plan.md) | Overall test plan, scope, types, schedule |
| [Test_Cases_Test_Scripts.md](Test_Cases_Test_Scripts.md) | Test cases for all modules |
| [UAT_Sign_Off_Document.md](UAT_Sign_Off_Document.md) | User Acceptance Testing sign-off form |
| [Bug_Defect_Reports.md](Bug_Defect_Reports.md) | Defect report template and active bug log |
| [Validation_Verification_Report.md](Validation_Verification_Report.md) | V&V report for regulated workflows |

---

## 🚀 7. Deployment & Operations Documentation

| File | Description |
|---|---|
| [Deployment_Guide_Runbook.md](Deployment_Guide_Runbook.md) | Step-by-step deployment guide |
| [Environment_Setup_Documentation.md](Environment_Setup_Documentation.md) | Dev/staging/prod environment setup |
| [CICD_Pipeline_Documentation.md](CICD_Pipeline_Documentation.md) | GitHub Actions CI/CD pipeline details |
| [Monitoring_Logging_Documentation.md](Monitoring_Logging_Documentation.md) | Monitoring stack, metrics, logging strategy |
| [Rollback_Plan.md](Rollback_Plan.md) | Rollback procedures for failed deployments |

---

## 📖 8. User-Facing Documentation

| File | Description |
|---|---|
| [User_Manual_Admin_Guide.md](User_Manual_Admin_Guide.md) | User manual for pharmacists, nurses, and admins |
| [Training_Materials.md](Training_Materials.md) | Training modules for all user roles |
| [FAQ_Troubleshooting_Guide.md](FAQ_Troubleshooting_Guide.md) | Common questions and troubleshooting steps |
| [Release_Notes_Changelog.md](Release_Notes_Changelog.md) | Release notes and version changelog |

---

## 🔧 9. Maintenance Documentation

| File | Description |
|---|---|
| [Maintenance_Plan.md](Maintenance_Plan.md) | Scheduled maintenance activities and SLA targets |
| [Version_Control_Change_Management_Log.md](Version_Control_Change_Management_Log.md) | Git strategy, change management process, and change log |
| [Known_Issues_Log.md](Known_Issues_Log.md) | Active known issues and workarounds |

---

*Total Documents: 38 files*
*Project: Pharmacy Management System*
*Maintained by: [Project Team]*
