import fs from 'fs';
import path from 'path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import {jsPDF} from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  FINISHED_BATCH_LIFECYCLE_STEPS,
  FINISHED_BATCH_RECONCILIATION_EXAMPLES,
  MODULE_GUIDE_SECTIONS,
  MODULE_PRIVILEGES_COMPLETE_GUIDE,
  SPECIAL_PRIVILEGES_AND_TOGGLES_GUIDE,
  SYSTEM_ABBREVIATIONS,
  SYSTEM_ROLE_SUMMARY,
  SYSTEM_SPECIAL_CASES,
  UNIVERSAL_WORKFLOWS,
} from './manual-content.ts';
import {buildAllSampleScreenshots, type ScreenArtifact} from './manual-screens.ts';

// System color (#2563EB) for subtitles, tables, borders, headers & UI accents
const SYSTEM_HEX = '2563EB';
const SYSTEM_RGB: [number, number, number] = [37, 99, 235];

// Green (#159E37) ONLY for Main Titles, Module Names, Page Numbers & Footers
const TITLE_GREEN_HEX = '159E37';
const TITLE_GREEN_RGB: [number, number, number] = [21, 158, 55];

const BLACK_HEX = '000000';
const SOFT_BLUE_HEX = 'EFF6FF';
const SOFT_BLUE_RGB: [number, number, number] = [239, 246, 255];

const GUIDE_NAME = "Guansa Ma'ed SMS Guide";
const POWERED_BY = 'Powered By Enyew M. IT Specialist || Full Stack Developer';

function systemBorders() {
  return {
    top: {style: BorderStyle.SINGLE, size: 6, color: SYSTEM_HEX},
    bottom: {style: BorderStyle.SINGLE, size: 6, color: SYSTEM_HEX},
    left: {style: BorderStyle.SINGLE, size: 6, color: SYSTEM_HEX},
    right: {style: BorderStyle.SINGLE, size: 6, color: SYSTEM_HEX},
    insideHorizontal: {style: BorderStyle.SINGLE, size: 4, color: SYSTEM_HEX},
    insideVertical: {style: BorderStyle.SINGLE, size: 4, color: SYSTEM_HEX},
  };
}

function makeDocxTable(
  headers: string[],
  rows: string[][],
  colWidths?: number[],
  lastColColor?: string
): Table {
  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map(
      (h, idx) =>
        new TableCell({
          width: colWidths?.[idx]
            ? {size: colWidths[idx], type: WidthType.PERCENTAGE}
            : undefined,
          shading: {fill: SYSTEM_HEX, type: ShadingType.CLEAR, color: 'auto'},
          margins: {top: 100, bottom: 100, left: 120, right: 120},
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: h,
                  bold: true,
                  size: 20,
                  color: 'FFFFFF',
                  font: 'Calibri',
                }),
              ],
            }),
          ],
        })
    ),
  });

  const dataRows = rows.map(
    (r, rIdx) =>
      new TableRow({
        children: r.map((cell, idx) => {
          const isLast = idx === r.length - 1;
          const textColor =
            idx === 0 ? SYSTEM_HEX : isLast && lastColColor ? lastColColor : BLACK_HEX;
          return new TableCell({
            width: colWidths?.[idx]
              ? {size: colWidths[idx], type: WidthType.PERCENTAGE}
              : undefined,
            shading:
              rIdx % 2 === 1
                ? {fill: 'F8FAFC', type: ShadingType.CLEAR, color: 'auto'}
                : undefined,
            margins: {top: 90, bottom: 90, left: 120, right: 120},
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: cell,
                    bold: idx === 0 || Boolean(isLast && lastColColor),
                    size: 19,
                    color: textColor,
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          });
        }),
      })
  );

  return new Table({
    width: {size: 100, type: WidthType.PERCENTAGE},
    borders: systemBorders(),
    rows: [headerRow, ...dataRows],
  });
}

async function generateWordManual(
  outPath: string,
  screens: Record<string, ScreenArtifact>,
  logoBuffer?: Buffer
): Promise<void> {
  const children: Array<Paragraph | Table> = [];

  // COVER PAGE (Logo + Guansa Ma'ed Stock MS + Date + Powered By + Summary Table)
  if (logoBuffer) {
    children.push(
      new Paragraph({
        spacing: {before: 300, after: 180},
        children: [
          new ImageRun({
            type: 'png',
            data: logoBuffer,
            transformation: {width: 96, height: 96},
          }),
        ],
      })
    );
  }

  children.push(
    new Paragraph({
      spacing: {before: logoBuffer ? 80 : 700, after: 140},
      children: [
        new TextRun({
          text: "GUANSA MA'ED STOCK MS",
          bold: true,
          size: 56,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 200},
      children: [
        new TextRun({
          text: `${GUIDE_NAME} — Complete System User Manual & Action Guide`,
          bold: true,
          size: 32,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 300},
      children: [
        new TextRun({
          text: 'Step-by-step enterprise ERP operational handbook covering all 15 modules, 75 role-based privileges, dual-channel Email & SMS OTP authentication, Executive Operations Dashboard (10 KPI cards & 5 charts), PRO/RFQ Purchase Requests (RFQ00001+), Purchasing-to-Stock Receive Queue verification, Raw Materials Module (Catalog, Available Raw Material, My Usage & Requisition Queue), Recipe percentage markup & Manual Override History, Recipe-configured Sales & POS with Bar Sale Returns, Finish Batch (ALC-*) variance, Reports 6 Category Cards, Enterprise Audit Trail & Timeline, sortable tables (5, 10, 25, 50, 100, All), and 9-Tab Settings Studio.',
          size: 22,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {before: 100, after: 280},
      shading: {fill: SOFT_BLUE_HEX, type: ShadingType.CLEAR, color: 'auto'},
      children: [
        new TextRun({
          text: `  ${POWERED_BY}  `,
          bold: true,
          size: 24,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Document Property', 'Details'],
      [
        ['Manual Title', GUIDE_NAME],
        ['System Name', "Guansa Ma'ed Stock MS (Enterprise Stock & Recipe ERP)"],
        ['Guide Scope', 'All 15 Enterprise ERP Modules, Actions, Roles & Sample Screenshots'],
        ['System Color', '#2563EB (Primary Blue — Subtitles, Tables, Borders, Headers & UI Accents)'],
        ['Title, Page # & Footer Color', '#159E37 (Main Titles, Module Names, Page Numbers & Footer)'],
        ['Supported Export Formats', 'PDF, Excel (.xlsx), CSV, and Print across Modules'],
        ['Authentication Mode', 'JWT Session + Dual-Channel OTP (Email + Ethiopian SMS)'],
        ['Engineered By', POWERED_BY],
        ['Date', '2026-12-07 (Production Update)'],
      ],
      [35, 65]
    ),
    new Paragraph({children: [new PageBreak()]})
  );

  // TABLE OF CONTENTS PAGE (LISTING ALL SECTIONS & MODULES)
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: {before: 80, after: 80},
      children: [
        new TextRun({
          text: 'Table of Contents — System Sections & All 15 Modules',
          bold: true,
          size: 32,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 160},
      children: [
        new TextRun({
          text: `Complete Operational Index for ${GUIDE_NAME}`,
          bold: true,
          size: 22,
          color: SYSTEM_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Section / Module', 'Module Title', 'Primary Scope & Key Capabilities'],
      [
        [
          'Section A',
          'System Abbreviations & Functional Glossary',
          `Full expansion and purpose of all ${SYSTEM_ABBREVIATIONS.length} operational, inventory, recipe, RBAC & finance abbreviations`,
        ],
        [
          'Section B',
          'Universal Add, Edit, Confirm Delete & Export Guide',
          'Consistent Add/Edit/Confirm Delete, Branch Filter, Page Size Selector & Export workflows + 10 Roles',
        ],
        [
          'Section C',
          "'Finished Raw Material Batch' Lifecycle & Production Walkthrough",
          'End-to-end ALC-2026-2655 lifecycle linking production output back to raw material consumption',
        ],
        ...MODULE_GUIDE_SECTIONS.map((m) => [
          `Module ${m.number}`,
          m.title,
          m.subtitle,
        ]),
      ],
      [18, 34, 48]
    ),
    new Paragraph({children: [new PageBreak()]})
  );

  // SECTION A: SYSTEM ABBREVIATIONS & FUNCTIONAL GLOSSARY
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: {before: 80, after: 80},
      children: [
        new TextRun({
          text: 'Section A: System Abbreviations & Functional Glossary',
          bold: true,
          size: 32,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 120},
      children: [
        new TextRun({
          text: "Complete Reference of Every Abbreviation, Full Term & Operational Function in Guansa Ma'ed",
          bold: true,
          size: 23,
          color: SYSTEM_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 160},
      children: [
        new TextRun({
          text: 'Every abbreviation appearing across navigation menus, forms, invoices, batch tags, reports, and system logs is defined below along with its exact operational purpose:',
          size: 20,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Abbreviation', 'Full Expansion', 'Purpose & System Function'],
      SYSTEM_ABBREVIATIONS.map((a) => [a.abbr, a.fullName, a.purpose]),
      [15, 29, 56]
    ),
    new Paragraph({children: [new PageBreak()]})
  );

  // SECTION B: UNIVERSAL ADD/EDIT/CONFIRM DELETE/EXPORT & ROLE QUICK REFERENCE
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: {before: 100, after: 80},
      children: [
        new TextRun({
          text: 'Section B: Universal Add, Edit, Confirm Delete & Export Guide',
          bold: true,
          size: 32,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 140},
      children: [
        new TextRun({
          text: 'Consistent Step-by-Step Operations Across All Modules & Reports',
          bold: true,
          size: 23,
          color: SYSTEM_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Operation', 'Required Privilege', 'How to Perform It'],
      UNIVERSAL_WORKFLOWS.map((w) => [w.operation, w.privilege, w.howTo]),
      [23, 21, 56]
    ),
    new Paragraph({
      spacing: {before: 240, after: 100},
      children: [
        new TextRun({
          text: 'System Roles, Branch Scope & Privilege Allocation (75 Total Privileges)',
          bold: true,
          size: 28,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 160},
      children: [
        new TextRun({
          text: 'Every menu link, Dashboard mode (Role-Related vs. All Dashboards), Branch Scope (Single / Selected / All Branches), action button (View, Create, Edit, Delete, Export), and all 5 special capabilities are governed dynamically by Role Management and User Management:',
          size: 20,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Role Name', 'Operational Purpose', 'Key Modules & Access'],
      SYSTEM_ROLE_SUMMARY.map((r) => [r.role, r.purpose, r.keyModules]),
      [22, 43, 35]
    ),
    new Paragraph({
      spacing: {before: 240, after: 100},
      children: [
        new TextRun({
          text: 'Complete All-Module Privilege Reference (14 Modules × 5 Actions = 70 Module Privileges + Examples)',
          bold: true,
          size: 26,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 120},
      children: [
        new TextRun({
          text: 'Every module checkbox (View, Add/Create, Edit/Update, Delete, Export, and Row "All") governs specific capabilities across both the React interface and backend API authorization middleware:',
          size: 20,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Module', 'View', 'Add / Create', 'Edit / Update', 'Delete', 'Export & Role Example'],
      MODULE_PRIVILEGES_COMPLETE_GUIDE.map((m) => [
        m.moduleName,
        m.viewPurpose,
        m.createPurpose,
        m.updatePurpose,
        m.deletePurpose,
        `${m.exportPurpose}\n${m.exampleAssignment}`,
      ]),
      [14, 18, 17, 17, 15, 19]
    ),
    new Paragraph({
      spacing: {before: 240, after: 100},
      children: [
        new TextRun({
          text: 'Special Cases, Conditional Checkboxes & Business Rules',
          bold: true,
          size: 26,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 120},
      children: [
        new TextRun({
          text: 'Every special checkbox, optional production trigger, stock gate, and override behavior across the system is documented below:',
          size: 20,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Special Option / Rule', 'Module & Location', 'Exact Behavior & When to Use'],
      SYSTEM_SPECIAL_CASES.map((s) => [s.optionOrRule, s.moduleLocation, s.purposeAndBehavior]),
      [28, 22, 50]
    ),
    new Paragraph({
      spacing: {before: 240, after: 100},
      children: [
        new TextRun({
          text: 'All 5 Special Privileges & Complete System On/Off Controls Reference',
          bold: true,
          size: 26,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 120},
      children: [
        new TextRun({
          text: 'Complete operational reference of every Special Privilege (RBAC) and every Settings & Module On/Off button/switch across Guansa Ma\'ed — explaining its function, business reason, ON behavior, and OFF behavior:',
          size: 20,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Privilege / Toggle', 'Category & Location', 'Function / Purpose & Reason', 'When ON (Enabled)', 'When OFF (Disabled)'],
      SPECIAL_PRIVILEGES_AND_TOGGLES_GUIDE.map((item) => [
        item.name,
        `${item.category}\n(${item.location})`,
        item.purposeAndReason,
        item.whenOn,
        item.whenOff,
      ]),
      [19, 17, 24, 21, 19]
    ),
    new Paragraph({
      spacing: {before: 240, after: 100},
      children: [
        new TextRun({
          text: 'Global Navigation & Universal Controls',
          bold: true,
          size: 26,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 120},
      children: [
        new TextRun({
          text: '• Left Sidebar & Collapsible Modules (Enterprise ERP Shell): Fixed 240px left sidebar with sticky top nav and dark-mode toggle. Collapsible Categories dropdown (All Categories, Product Category, Raw Material Category), Inventory dropdown (Stock Overview, Purchase Requests PRO/RFQ, Stock Receive Queue, Raw Material Queue, Receive Stock, Multi-Item Stock Transfer, Multi-Item Stock Out / Adjustment), and Raw Materials dropdown (Raw Materials Catalog, Available Raw Material, My Usage, Requisition Queue).\n• Top-Right Header Controls (All Roles): User Guide, Notification Bell ("Mark all read" + panel-only "Clear" beside "View all alerts"), Dark/Light Mode switch, and User Profile menu open on a single click and auto-close cleanly on outside click, Escape, or page/action selection.\n• End-to-End Flow: Inventory/Store Officer creates multi-item PRO/RFQ (RFQ00001+) -> Purchasing Officer reviews & accepts items and logs Purchase -> Inventory Officer verifies and accepts full or partial quantities in Stock Receive Queue -> Sales Officer requests raw materials -> Inventory Officer approves in Inventory -> Raw Material Queue into Available Raw Material -> Privileged roles prepare in Recipes module (conditional Manual Override if empty/short, logged to Override History) -> Sales & POS sells recipe-configured Products & direct-sale items (supporting Bar Sale Returns).\n• Universal Role-Scoped Dashboard & Executive All Mode: Every authenticated user has Dashboard in the sidebar scoped to their permitted modules/branches; assigning all 5 Dashboard checkboxes unlocks the full Super Admin Executive Dashboard.\n• Complete Audit Logging & Branch Isolation: Every system activity is recorded with before/after context in Audit Logs. Non-Super Admin users default to Single Branch access unless assigned Selected or All Branches.\n• Sortable Enterprise Tables & Pagination: Sticky table headers, column sorting, search, Export Report (As PDF, As Excel, As CSV, Print), and unified pagination (5, 10, 25, 50, 100, All) displaying "Showing X–Y of Z records".',
          size: 20,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({children: [new PageBreak()]})
  );

  // SECTION C: 'FINISHED RAW MATERIAL BATCH' LIFECYCLE & PRODUCTION-TO-CONSUMPTION WALKTHROUGH
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: {before: 80, after: 80},
      children: [
        new TextRun({
          text: "Section C: 'Finished Raw Material Batch' Lifecycle & Production Walkthrough",
          bold: true,
          size: 32,
          color: TITLE_GREEN_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 120},
      children: [
        new TextRun({
          text: 'End-to-End Walkthrough (e.g., ALC-2026-2655): How Production Output Links Back to Raw Material Consumption',
          bold: true,
          size: 23,
          color: SYSTEM_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 160},
      children: [
        new TextRun({
          text: "Every unit of production output—whether sold made-to-order at POS (INV-*) or pre-produced in a kitchen/barista batch (PRD-*)—traces directly back to raw material inventory through Guansa Ma'ed Stock MS recipe rules and Raw Material Allocation Batches (ALC-*). Below is the complete lifecycle from initial requisition to final Finish Batch settlement.",
          size: 20,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Lifecycle Stage', 'Primary Role', 'How Output Links Back to Raw Material Consumption'],
      FINISHED_BATCH_LIFECYCLE_STEPS.map((s) => [s.stage, s.actor, s.systemBehavior]),
      [25, 22, 53]
    ),
    new Paragraph({
      spacing: {before: 220, after: 100},
      children: [
        new TextRun({
          text: 'Worked Reconciliation Walkthrough — ALC-2026-2655 (1.00 KG Sugar @ 110 ETB/KG)',
          bold: true,
          size: 23,
          color: SYSTEM_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: {after: 120},
      children: [
        new TextRun({
          text: 'Formula executed when clicking "Finish Batch":  Actual Consumed = Issued Qty - Returned Qty  |  Variance = Expected Recipe Used Qty - Actual Consumed.',
          bold: true,
          size: 20,
          color: BLACK_HEX,
          font: 'Calibri',
        }),
      ],
    }),
    makeDocxTable(
      ['Outcome Scenario', 'Issued', 'Recipe Used (Output Link)', 'Returned Qty', 'Actual Consumed', 'Result & Accounting Impact'],
      FINISHED_BATCH_RECONCILIATION_EXAMPLES.map((e) => [
        e.scenario,
        e.issued,
        e.posRecipeUsed,
        e.returnedQty,
        e.actualConsumed,
        e.outcome,
      ]),
      [20, 10, 18, 12, 12, 28]
    ),
    new Paragraph({children: [new PageBreak()]})
  );

  // ALL 15 MODULES
  for (let i = 0; i < MODULE_GUIDE_SECTIONS.length; i++) {
    const mod = MODULE_GUIDE_SECTIONS[i];
    const scr = screens[mod.screenKey];
    const scr2 = mod.secondaryScreenKey ? screens[mod.secondaryScreenKey] : undefined;

    // Module Name / Main Title (#159E37)
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: {before: 80, after: 60},
        children: [
          new TextRun({
            text: `Module ${mod.number}: ${mod.title}`,
            bold: true,
            size: 32,
            color: TITLE_GREEN_HEX,
            font: 'Calibri',
          }),
        ],
      }),
      // Module Subtitle (System Color #2563EB)
      new Paragraph({
        spacing: {after: 140},
        children: [
          new TextRun({
            text: mod.subtitle,
            bold: true,
            size: 23,
            color: SYSTEM_HEX,
            font: 'Calibri',
          }),
        ],
      }),
      new Paragraph({
        spacing: {after: 100},
        children: [
          new TextRun({
            text: mod.overview,
            size: 21,
            color: BLACK_HEX,
            font: 'Calibri',
          }),
        ],
      }),
      new Paragraph({
        spacing: {after: 160},
        shading: {fill: SOFT_BLUE_HEX, type: ShadingType.CLEAR, color: 'auto'},
        children: [
          new TextRun({
            text: `Access Control: ${mod.rolesSummary}`,
            bold: true,
            size: 19,
            color: SYSTEM_HEX,
            font: 'Calibri',
          }),
        ],
      })
    );

    // Primary Sample Screenshot
    if (scr) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {before: 80, after: 80},
          children: [
            new ImageRun({
              type: 'png',
              data: scr.png,
              transformation: {width: 600, height: 337},
            }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {after: 180},
          children: [
            new TextRun({
              text: scr.caption,
              bold: true,
              italics: true,
              size: 18,
              color: SYSTEM_HEX,
              font: 'Calibri',
            }),
          ],
        })
      );
    }

    // Secondary Sample Screenshot (Figure 5B)
    if (scr2) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {before: 80, after: 80},
          children: [
            new ImageRun({
              type: 'png',
              data: scr2.png,
              transformation: {width: 600, height: 337},
            }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {after: 180},
          children: [
            new TextRun({
              text: scr2.caption,
              bold: true,
              italics: true,
              size: 18,
              color: SYSTEM_HEX,
              font: 'Calibri',
            }),
          ],
        })
      );
    }

    // Actions Table Subtitle (System Color #2563EB)
    children.push(
      new Paragraph({
        spacing: {before: 60, after: 100},
        children: [
          new TextRun({
            text: `${mod.number}.1 Step-by-Step Actions & Required Privileges`,
            bold: true,
            size: 23,
            color: SYSTEM_HEX,
            font: 'Calibri',
          }),
        ],
      }),
      makeDocxTable(
        ['Action', 'Required Privilege', 'Step-by-Step Instructions'],
        mod.actions.map((a) => [a.action, a.permission, a.steps]),
        [24, 21, 55]
      )
    );

    if (mod.tips && mod.tips.length > 0) {
      children.push(
        new Paragraph({
          spacing: {before: 140, after: 60},
          children: [
            new TextRun({
              text: `${mod.number}.2 Operational Notes & Best Practices`,
              bold: true,
              size: 22,
              color: SYSTEM_HEX,
              font: 'Calibri',
            }),
          ],
        }),
        ...mod.tips.map(
          (t) =>
            new Paragraph({
              spacing: {after: 60},
              children: [
                new TextRun({
                  text: `• ${t}`,
                  size: 20,
                  color: BLACK_HEX,
                  font: 'Calibri',
                }),
              ],
            })
        )
      );
    }

    if (i < MODULE_GUIDE_SECTIONS.length - 1) {
      children.push(new Paragraph({children: [new PageBreak()]}));
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {top: 900, bottom: 900, left: 950, right: 950},
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `${GUIDE_NAME} — Official User Manual`,
                    size: 18,
                    bold: true,
                    color: SYSTEM_HEX,
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${GUIDE_NAME}  |  ${POWERED_BY}  |  Page `,
                    size: 17,
                    bold: true,
                    color: TITLE_GREEN_HEX,
                    font: 'Calibri',
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 17,
                    bold: true,
                    color: TITLE_GREEN_HEX,
                    font: 'Calibri',
                  }),
                  new TextRun({
                    text: ' of ',
                    size: 17,
                    bold: true,
                    color: TITLE_GREEN_HEX,
                    font: 'Calibri',
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    size: 17,
                    bold: true,
                    color: TITLE_GREEN_HEX,
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  fs.writeFileSync(outPath, buffer);
}

interface TocEntry {
  section: string;
  title: string;
  scope: string;
  pageNumber: number;
}

function generatePdfManual(
  outPath: string,
  screens: Record<string, ScreenArtifact>,
  logoBuffer?: Buffer
): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  const pageW = doc.internal.pageSize.getWidth(); // 210mm
  const pageH = doc.internal.pageSize.getHeight(); // 297mm
  const margin = 14;
  const contentW = pageW - margin * 2;

  const setSystemColor = () => doc.setTextColor(...SYSTEM_RGB);
  const setTitleGreen = () => doc.setTextColor(...TITLE_GREEN_RGB);
  const setBlack = () => doc.setTextColor(0, 0, 0);

  // COVER PAGE (Page 1: Logo + Guansa Ma'ed Stock MS + Date + Powered By + Details Table)
  doc.setFillColor(...SYSTEM_RGB);
  doc.rect(0, 0, pageW, 12, 'F');

  let coverY = 26;
  if (logoBuffer) {
    const logoDataUrl = `data:image/png;base64,${logoBuffer.toString('base64')}`;
    doc.addImage(logoDataUrl, 'PNG', margin, 22, 28, 28, 'gm_logo', 'FAST');
    coverY = 58;
  }

  // Main Titles in #159E37
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(26);
  doc.text("GUANSA MA'ED STOCK MS", margin, coverY);

  doc.setFontSize(16.5);
  const titleLines = doc.splitTextToSize(
    `${GUIDE_NAME} — Complete System User Manual & Action Guide`,
    contentW
  );
  doc.text(titleLines, margin, coverY + 12);

  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const introLines = doc.splitTextToSize(
    'Step-by-step enterprise ERP operational handbook covering all 15 modules, 75 role-based privileges, dual-channel Email & SMS OTP authentication, Executive Operations Center (10 KPIs & 5 charts), PRO/RFQ Purchase Requests (RFQ00001+), Purchasing-to-Stock Receive Queue verification, Raw Materials Module, Recipe % markup & Manual Override History, Recipe-configured Sales & POS with Bar Returns, Finish Batch (ALC-*) lifecycle, Reports 6 Category Cards, sortable tables (5, 10, 25, 50, 100, All), and 9-Tab Settings Studio.',
    contentW
  );
  const introY = coverY + 26;
  doc.text(introLines, margin, introY);

  const bannerY = introY + introLines.length * 4.5 + 4;
  // Powered By Banner (System Border #2563EB, Green Title Credit #159E37)
  doc.setFillColor(...SOFT_BLUE_RGB);
  doc.setDrawColor(...SYSTEM_RGB);
  doc.roundedRect(margin, bannerY, contentW, 11, 2, 2, 'FD');
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(POWERED_BY, pageW / 2, bannerY + 7.2, {align: 'center'});

  autoTable(doc, {
    startY: bannerY + 16,
    margin: {left: margin, right: margin},
    head: [['Document Property', 'Details']],
    body: [
      ['Manual Title', GUIDE_NAME],
      ['System Name', "Guansa Ma'ed Stock MS (Enterprise Stock & Recipe ERP)"],
      ['Guide Scope', 'All 15 Enterprise ERP Modules, Batch Lifecycle Walkthrough, Roles & Screenshots'],
      ['System Color', '#2563EB (Primary Blue — Subtitles, Tables, Borders, Headers & UI Accents)'],
      ['Title, Page # & Footer Color', '#159E37 (Main Titles, Module Names, Page Numbers & Footer)'],
      ['Supported Exports', 'PDF, Excel (.xlsx), CSV, and Print across Modules'],
      ['Authentication Mode', 'JWT Session + Dual-Channel OTP (Email + Ethiopian SMS)'],
      ['Engineered By', POWERED_BY],
      ['Date', '2026-12-07 (Production Update)'],
    ],
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold'},
    bodyStyles: {textColor: [0, 0, 0], lineColor: SYSTEM_RGB, lineWidth: 0.25},
    columnStyles: {
      0: {cellWidth: 58, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: contentW - 58},
    },
  });

  // RESERVE PAGE 2 FOR TABLE OF CONTENTS
  doc.addPage();
  const tocPageNumber = doc.getNumberOfPages();
  const tocEntries: TocEntry[] = [];

  // SECTION A: SYSTEM ABBREVIATIONS & FUNCTIONAL GLOSSARY
  doc.addPage();
  tocEntries.push({
    section: 'Section A',
    title: 'System Abbreviations & Functional Glossary',
    scope: `Full term & purpose of ${SYSTEM_ABBREVIATIONS.length} ERP, inventory, recipe, RBAC & finance codes`,
    pageNumber: doc.getNumberOfPages(),
  });
  let y = 24;
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Section A: System Abbreviations & Functional Glossary', margin, y);
  y += 6.5;
  setSystemColor();
  doc.setFontSize(11);
  doc.text("Every System Abbreviation, Full Expansion & Operational Purpose in Guansa Ma'ed", margin, y);
  y += 6;
  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const abbrIntro = doc.splitTextToSize(
    'Reference dictionary explaining every abbreviation used across menus, line-item forms, batch tags, invoices, audit logs, and reports:',
    contentW
  );
  doc.text(abbrIntro, margin, y);
  y += abbrIntro.length * 4.6 + 3;

  autoTable(doc, {
    startY: y,
    margin: {left: margin, right: margin, bottom: 20},
    head: [['Abbreviation', 'Full Term', 'Purpose & System Function']],
    body: SYSTEM_ABBREVIATIONS.map((a) => [a.abbr, a.fullName, a.purpose]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 9.2},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 8.3, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 26, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 50, fontStyle: 'bold'},
      2: {cellWidth: contentW - 76},
    },
  });

  // SECTION B: UNIVERSAL ADD/EDIT/CONFIRM DELETE/EXPORT & ROLE REFERENCE
  doc.addPage();
  tocEntries.push({
    section: 'Section B',
    title: 'Universal Add, Edit, Confirm Delete & Export Guide',
    scope: 'Standard actions, Branch Filter, Page Size Selector & Role Reference',
    pageNumber: doc.getNumberOfPages(),
  });
  y = 24;
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Section B: Universal Add, Edit, Confirm Delete & Export Guide', margin, y);
  y += 6.5;
  setSystemColor();
  doc.setFontSize(11);
  doc.text('Consistent Step-by-Step Operations Across All Modules & Reports', margin, y);
  y += 5;

  autoTable(doc, {
    startY: y,
    margin: {left: margin, right: margin},
    head: [['Operation', 'Required Privilege', 'How to Perform It']],
    body: UNIVERSAL_WORKFLOWS.map((w) => [w.operation, w.privilege, w.howTo]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 9.2},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 8.5, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 40, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 36},
      2: {cellWidth: contentW - 76},
    },
  });

  y = ((doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY || 110) + 9;
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('System Overview & Role Quick Reference (75 Total Privileges)', margin, y);
  y += 6;

  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const roleIntro = doc.splitTextToSize(
    'Every menu item, Dashboard view (Role-Related vs. All Dashboards), Branch Scope (Single / Selected / All), action button, and all 5 special capabilities are governed by Role & User Management:',
    contentW
  );
  doc.text(roleIntro, margin, y);
  y += roleIntro.length * 4.6 + 3;

  autoTable(doc, {
    startY: y,
    margin: {left: margin, right: margin, bottom: 20},
    head: [['Role Name', 'Operational Purpose', 'Key Modules & Access']],
    body: SYSTEM_ROLE_SUMMARY.map((r) => [r.role, r.purpose, r.keyModules]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 9.2},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 8.4, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 38, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 78},
      2: {cellWidth: contentW - 116},
    },
  });

  const afterRolesY = (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY || 220;
  y = afterRolesY + 8;
  if (y > pageH - 55) {
    doc.addPage();
    y = 22;
  }
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('All 14 Modules & 70 Standard Action Privileges (With Purpose & Examples)', margin, y);
  y += 5.5;
  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.1);
  doc.text(
    'Detailed breakdown of View, Add/Create, Edit/Update, Delete, and Export privileges across all 14 ERP modules (combined with the 5 Special Privileges = 75 Total Privileges):',
    margin,
    y
  );
  y += 4;

  autoTable(doc, {
    startY: y,
    margin: {left: margin, right: margin, bottom: 20},
    head: [['Module', 'View', 'Add / Create', 'Edit / Update', 'Delete', 'Export & Role Example']],
    body: MODULE_PRIVILEGES_COMPLETE_GUIDE.map((m) => [
      m.moduleName,
      m.viewPurpose,
      m.createPurpose,
      m.updatePurpose,
      m.deletePurpose,
      `${m.exportPurpose}\n${m.exampleAssignment}`,
    ]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 8.1},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 7.2, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 24, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 32},
      2: {cellWidth: 31},
      3: {cellWidth: 31},
      4: {cellWidth: 27},
      5: {cellWidth: contentW - 145},
    },
  });

  const afterModPrivY = (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY || 220;
  y = afterModPrivY + 8;
  if (y > pageH - 55) {
    doc.addPage();
    y = 22;
  }
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Special Cases, Conditional Checkboxes & Business Rules', margin, y);
  y += 5.5;
  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.text(
    'Reference of every special checkbox, optional production trigger, stock gate, and override rule across modules:',
    margin,
    y
  );
  y += 4;

  autoTable(doc, {
    startY: y,
    margin: {left: margin, right: margin, bottom: 20},
    head: [['Special Option / Rule', 'Module & Location', 'Exact Behavior & When to Use']],
    body: SYSTEM_SPECIAL_CASES.map((s) => [s.optionOrRule, s.moduleLocation, s.purposeAndBehavior]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 9},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 8.2, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 48, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 38},
      2: {cellWidth: contentW - 86},
    },
  });

  const afterSpecialY = (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY || 220;
  y = afterSpecialY + 8;
  if (y > pageH - 55) {
    doc.addPage();
    y = 22;
  }
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('All 5 Special Privileges & Complete System On/Off Controls Reference', margin, y);
  y += 5.5;
  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.1);
  doc.text(
    'Complete guide to every Special Privilege (RBAC) and Settings/Module ON/OFF switch with purpose, reason, ON & OFF effects:',
    margin,
    y
  );
  y += 4;

  autoTable(doc, {
    startY: y,
    margin: {left: margin, right: margin, bottom: 20},
    head: [['Privilege / Toggle', 'Category & Location', 'Function / Purpose & Reason', 'When ON', 'When OFF']],
    body: SPECIAL_PRIVILEGES_AND_TOGGLES_GUIDE.map((item) => [
      item.name,
      `${item.category}\n(${item.location})`,
      item.purposeAndReason,
      item.whenOn,
      item.whenOff,
    ]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 8.3},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 7.5, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 34, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 30},
      2: {cellWidth: 42},
      3: {cellWidth: (contentW - 106) / 2},
      4: {cellWidth: (contentW - 106) / 2},
    },
  });

  const afterTogglesY = (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY || 220;
  y = afterTogglesY + 8;
  if (y > pageH - 46) {
    doc.addPage();
    y = 22;
  }
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Global Navigation & Universal Controls', margin, y);
  y += 5.5;
  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  const globalTips = [
    '• Left Sidebar Dropdowns: Categories expands to All Categories, Product Category, and Raw Material Category; Inventory expands to Stock Overview, Purchase Requests, Stock Receive Queue, Raw Material Queue, Receive Stock, Multi-Item Stock Transfer, and Multi-Item Stock Out / Adjustment; Raw Materials expands to Raw Materials Catalog, Available Raw Material, My Usage, and Requisition Queue.',
    '• Top-Right Header Menus (All Roles): User Guide, Notification Bell ("Mark all read" + panel-only "Clear" beside "View all alerts"), Theme Toggle, and User Profile open on single click and close automatically on outside click, Escape, or route/action change.',
    '• Controlled Flow: Inventory PRO/RFQ Purchase Request -> Purchase Officer acceptance & GRN Purchase -> Inventory Officer full/partial Stock Receive Queue -> Sales Officer Raw Material Request -> Inventory -> Raw Material Queue approval -> Recipes Preparation (conditional Manual Override) -> Sales & POS.',
    '• Universal Role Dashboard: Every user sees Dashboard scoped by role permissions; selecting "All" 5 Dashboard checkboxes unlocks the Full Executive Dashboard.',
    '• Complete Audit Logs & Timeline: Tracks every auth, inventory, RFQ, partial/full GRN, raw material queue, recipe, sale, return, user, role, and setting event.',
    '• Sortable Tables & Page Size Selector: Sticky headers, column sorting, search, and pagination (5, 10, 25, 50, 100, All), and deletions prompt Confirm Delete.',
    '• Export Report vs. Single Document Print: Top-right "Export Report" exports PDF/Excel/CSV/Print table; "Print Receipt" / "Print GRN" / "Print RFQ" / "Print Label" prints ONLY that single document.',
  ];
  for (const line of globalTips) {
    const wrapped = doc.splitTextToSize(line, contentW);
    doc.text(wrapped, margin, y);
    y += wrapped.length * 4.5 + 1.5;
  }

  // SECTION C: 'FINISHED RAW MATERIAL BATCH' LIFECYCLE & PRODUCTION WALKTHROUGH
  doc.addPage();
  tocEntries.push({
    section: 'Section C',
    title: "'Finished Raw Material Batch' Lifecycle & Walkthrough",
    scope: 'ALC-2026-2655 lifecycle linking production output back to raw consumption',
    pageNumber: doc.getNumberOfPages(),
  });
  y = 24;
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15.5);
  doc.text("Section C: 'Finished Raw Material Batch' Lifecycle & Walkthrough", margin, y);
  y += 6.5;
  setSystemColor();
  doc.setFontSize(10.8);
  doc.text(
    'ALC-2026-2655 Walkthrough: Linking Production Output Back to Raw Material Consumption',
    margin,
    y
  );
  y += 6;
  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.4);
  const batchIntro = doc.splitTextToSize(
    "Every unit of production output—whether sold made-to-order at POS (INV-*) or pre-produced in a kitchen/barista batch (PRD-*)—links directly back to raw material inventory through recipe ratios and Raw Material Allocation Batches (ALC-*). Follow the end-to-end lifecycle below from initial issuance to Finish Batch settlement:",
    contentW
  );
  doc.text(batchIntro, margin, y);
  y += batchIntro.length * 4.5 + 3;

  autoTable(doc, {
    startY: y,
    margin: {left: margin, right: margin, bottom: 20},
    head: [['Lifecycle Stage', 'Primary Role', 'How Output Links Back to Raw Material Consumption']],
    body: FINISHED_BATCH_LIFECYCLE_STEPS.map((s) => [s.stage, s.actor, s.systemBehavior]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 9},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 8.3, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 42, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 34, fontStyle: 'bold'},
      2: {cellWidth: contentW - 76},
    },
  });

  y = ((doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY || 160) + 8;
  if (y > pageH - 65) {
    doc.addPage();
    y = 22;
  }
  setSystemColor();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('Worked Reconciliation Example — ALC-2026-2655 (1.00 KG Sugar @ 110 ETB/KG)', margin, y);
  y += 5;
  setBlack();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    'Formula on Finish Batch: Actual Consumed = Issued Qty - Returned Qty  |  Variance = Expected Recipe Used Qty - Actual Consumed',
    margin,
    y
  );
  y += 4;

  autoTable(doc, {
    startY: y,
    margin: {left: margin, right: margin, bottom: 20},
    head: [['Scenario', 'Issued', 'Recipe Output Link', 'Returned', 'Consumed', 'Result & Impact']],
    body: FINISHED_BATCH_RECONCILIATION_EXAMPLES.map((e) => [
      e.scenario,
      e.issued,
      e.posRecipeUsed,
      e.returnedQty,
      e.actualConsumed,
      e.outcome,
    ]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 8.6},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 8.1, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 36, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 16},
      2: {cellWidth: 32},
      3: {cellWidth: 18},
      4: {cellWidth: 18},
      5: {cellWidth: contentW - 120},
    },
  });

  // ALL 15 MODULES
  for (const mod of MODULE_GUIDE_SECTIONS) {
    doc.addPage();
    const startPage = doc.getNumberOfPages();
    tocEntries.push({
      section: `Module ${mod.number}`,
      title: mod.title,
      scope: mod.subtitle,
      pageNumber: startPage,
    });

    y = 22;

    // Module Name / Main Title (#159E37)
    setTitleGreen();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    const modTitleLines = doc.splitTextToSize(`Module ${mod.number}: ${mod.title}`, contentW);
    doc.text(modTitleLines, margin, y);
    y += modTitleLines.length * 6.5;

    // Module Subtitle (System Color #2563EB)
    setSystemColor();
    doc.setFontSize(11);
    const modSubLines = doc.splitTextToSize(mod.subtitle, contentW);
    doc.text(modSubLines, margin, y);
    y += modSubLines.length * 5 + 3;

    // Overview (Black)
    setBlack();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.8);
    const ovLines = doc.splitTextToSize(mod.overview, contentW);
    doc.text(ovLines, margin, y);
    y += ovLines.length * 4.7 + 2;

    // Access Strip (System Color #2563EB)
    doc.setFillColor(...SOFT_BLUE_RGB);
    doc.setDrawColor(...SYSTEM_RGB);
    doc.roundedRect(margin, y, contentW, 8, 1.5, 1.5, 'FD');
    setSystemColor();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.text(`Access Control: ${mod.rolesSummary}`, margin + 3, y + 5.3);
    y += 12;

    // Primary Sample Screenshot
    const scr = screens[mod.screenKey];
    if (scr) {
      const imgW = contentW;
      const imgH = (imgW * 630) / 1120; // ~102mm
      const dataUrl = `data:image/png;base64,${scr.png.toString('base64')}`;
      doc.addImage(dataUrl, 'PNG', margin, y, imgW, imgH, mod.id, 'FAST');
      y += imgH + 4.5;

      setSystemColor();
      doc.setFont('helvetica', 'bolditalic');
      doc.setFontSize(8.8);
      doc.text(scr.caption, pageW / 2, y, {align: 'center'});
      y += 7;
    }

    // Optional Secondary Sample Screenshot (Figure 5B)
    const scr2 = mod.secondaryScreenKey ? screens[mod.secondaryScreenKey] : undefined;
    if (scr2) {
      const imgW = contentW;
      const imgH = (imgW * 630) / 1120;
      if (y + imgH + 14 > pageH - 22) {
        doc.addPage();
        y = 22;
      }
      const dataUrl2 = `data:image/png;base64,${scr2.png.toString('base64')}`;
      doc.addImage(dataUrl2, 'PNG', margin, y, imgW, imgH, `${mod.id}_2`, 'FAST');
      y += imgH + 4.5;

      setSystemColor();
      doc.setFont('helvetica', 'bolditalic');
      doc.setFontSize(8.8);
      doc.text(scr2.caption, pageW / 2, y, {align: 'center'});
      y += 7;
    }

    // Actions Table Subtitle (System Color #2563EB)
    if (y > pageH - 65) {
      doc.addPage();
      y = 22;
    }
    setSystemColor();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(`${mod.number}.1 Step-by-Step Actions & Required Privileges`, margin, y);
    y += 4;

    autoTable(doc, {
      startY: y,
      margin: {left: margin, right: margin, bottom: 20},
      head: [['Action', 'Required Privilege', 'Step-by-Step Instructions']],
      body: mod.actions.map((a) => [a.action, a.permission, a.steps]),
      theme: 'grid',
      headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 9.2},
      bodyStyles: {textColor: [0, 0, 0], fontSize: 8.6, lineColor: SYSTEM_RGB, lineWidth: 0.2},
      columnStyles: {
        0: {cellWidth: 42, fontStyle: 'bold', textColor: SYSTEM_RGB},
        1: {cellWidth: 36},
        2: {cellWidth: contentW - 78},
      },
    });

    if (mod.tips && mod.tips.length > 0) {
      let tipsY =
        ((doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY || y) + 7;
      if (tipsY > pageH - 36) {
        doc.addPage();
        tipsY = 22;
      }
      setSystemColor();
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text(`${mod.number}.2 Operational Notes & Best Practices`, margin, tipsY);
      tipsY += 5;

      setBlack();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      for (const tip of mod.tips) {
        const lines = doc.splitTextToSize(`• ${tip}`, contentW);
        doc.text(lines, margin, tipsY);
        tipsY += lines.length * 4.5 + 1.5;
      }
    }
  }

  // POPULATE TABLE OF CONTENTS ON PAGE 2 WITH EXACT PAGE NUMBERS
  doc.setPage(tocPageNumber);
  setTitleGreen();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('Table of Contents — All Sections & 15 Modules', margin, 24);
  setSystemColor();
  doc.setFontSize(10.5);
  doc.text(
    `Complete Operational Index for ${GUIDE_NAME} (${doc.getNumberOfPages()} Total Pages)`,
    margin,
    30.5
  );

  autoTable(doc, {
    startY: 36,
    margin: {left: margin, right: margin, bottom: 20},
    head: [['Section / Module', 'Title', 'Scope & Key Features', 'Page']],
    body: tocEntries.map((entry) => [
      entry.section,
      entry.title,
      entry.scope,
      `p. ${entry.pageNumber}`,
    ]),
    theme: 'grid',
    headStyles: {fillColor: SYSTEM_RGB, textColor: 255, fontStyle: 'bold', fontSize: 9.2},
    bodyStyles: {textColor: [0, 0, 0], fontSize: 8.3, lineColor: SYSTEM_RGB, lineWidth: 0.2},
    columnStyles: {
      0: {cellWidth: 26, fontStyle: 'bold', textColor: SYSTEM_RGB},
      1: {cellWidth: 54, fontStyle: 'bold'},
      2: {cellWidth: contentW - 96},
      3: {cellWidth: 16, halign: 'right', fontStyle: 'bold', textColor: TITLE_GREEN_RGB},
    },
  });

  // Running header (#2563EB) & footer + page number (#159E37) across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (p > 1) {
      doc.setDrawColor(...SYSTEM_RGB);
      doc.line(margin, 13, pageW - margin, 13);
      setSystemColor();
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(`${GUIDE_NAME} — Official User Manual`, pageW - margin, 10.5, {
        align: 'right',
      });
    }
    doc.setDrawColor(...TITLE_GREEN_RGB);
    doc.line(margin, pageH - 15, pageW - margin, pageH - 15);
    setTitleGreen();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text(`${GUIDE_NAME}  ·  ${POWERED_BY}`, margin, pageH - 9.2);
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 9.2, {align: 'right'});
  }

  const pdfArrayBuffer = doc.output('arraybuffer');
  fs.writeFileSync(outPath, Buffer.from(pdfArrayBuffer));
}

async function main() {
  const docsDir = path.resolve(process.cwd(), 'public', 'docs');
  fs.mkdirSync(docsDir, {recursive: true});

  const logoPath = path.resolve(process.cwd(), 'public', 'logo.png');
  const logoBuffer = fs.existsSync(logoPath) ? fs.readFileSync(logoPath) : undefined;

  console.log('Rendering sample screenshots for all 15 modules...');
  const screens = buildAllSampleScreenshots();

  const docxPath = path.join(docsDir, 'Guansa-Maed-User-Manual.docx');
  const pdfPath = path.join(docsDir, 'Guansa-Maed-User-Manual.pdf');

  console.log('Building Word (.docx) user manual...');
  await generateWordManual(docxPath, screens, logoBuffer);

  console.log('Building PDF (.pdf) user manual...');
  generatePdfManual(pdfPath, screens, logoBuffer);

  console.log('Generated manuals:');
  console.log(' -', docxPath, `${Math.round(fs.statSync(docxPath).size / 1024)} KB`);
  console.log(' -', pdfPath, `${Math.round(fs.statSync(pdfPath).size / 1024)} KB`);
}

main().catch((err) => {
  console.error('Manual generation failed:', err);
  process.exit(1);
});
