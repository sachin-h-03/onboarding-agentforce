/* =====================================================================
   GENERATED - do not edit by hand.
   The journey (service, stages, steps, sections, fields, options, documents,
   fees, activity catalogue) is configured in custom metadata (Onb_*__mdt) and
   Business_Activity__c records. Signed-in applicants and the Authority's
   review screen load it from Salesforce (OnbJourneyService); this copy is for
   guests and the static build.

   Regenerate after changing the metadata:  node scripts/onb/pull-journey.mjs
   Source: hand-written onbServiceConfig.js (before the move to custom metadata)
   ===================================================================== */
const JOURNEY = {
    "version": "seed",
    "SERVICE": {
        "key": "company-registration",
        "code": "ONB-CR-001",
        "name": "Company Registration",
        "applicationType": "New company onboarding",
        "category": "Company Setup",
        "icon": "building",
        "description": "Register a new company with the Authority - legal entity, officers, shareholders, beneficial owners and documents.",
        "processingTime": "5–7 working days",
        "feeLabel": "AED 10 NER fee, paid with Stage 1 · licence fee waived for the first year",
        "instructions": "Registration runs in two stages. Stage 1: answer the set-up questions, enter your company details, proposed names, officers, shareholders and beneficial owners, then pay the NER fee and submit. The Authority approves your name and verifies your shareholders and beneficial owners. Stage 2 opens once Stage 1 is approved: generate your documents with the approved name, have them signed and notarised, upload them with your supporting documents and submit.",
        "beforeYouStart": [
            "You must appoint a General Manager, at least 2 Directors and a Secretary.",
            "Have passport details for every officer, shareholder and beneficial owner.",
            "Know your share structure: authorised and issued number of shares.",
            "Non-GCC General Managers must be sponsored for residency within 30 days of licence issuance."
        ],
        "submissionRequirements": [
            "Stage 1 - every step is completed and both proposed names pass the availability check.",
            "Stage 1 - the Terms and Conditions are accepted, the declaration is confirmed and the NER fee is paid.",
            "Stage 2 - the generated documents are signed, notarised and uploaded (or notarised through the Document Notarization service).",
            "Stage 2 - every required supporting document is uploaded and the document declaration is confirmed."
        ],
        "afterSubmit": "After Stage 1 the Authority approves and reserves one of your names and verifies your officers, shareholders and beneficial owners. Anything that needs correcting comes back to you - only those sections, records, fields or documents open. Once Stage 1 is approved, Stage 2 opens for your documents. After the Authority verifies them, your licence is issued and your Business Portal opens."
    },
    "STAGE_INFO": {
        "1": {
            "n": 1,
            "short": "Stage 1",
            "title": "Application & approval",
            "label": "Stage 1 · Application & approval",
            "desc": "Company details, proposed names, officers, shareholders and beneficial owners. Pay the NER fee and submit - the Authority approves your name and verifies the people behind the company."
        },
        "2": {
            "n": 2,
            "short": "Stage 2",
            "title": "Documents",
            "label": "Stage 2 · Documents",
            "desc": "Opens when Stage 1 is approved. Generate your documents with the approved name, have them signed and notarised, then upload them with your supporting documents."
        }
    },
    "COUNTRIES": [
        "United Arab Emirates",
        "Saudi Arabia",
        "Bahrain",
        "Kuwait",
        "Oman",
        "Qatar",
        "India",
        "Pakistan",
        "Egypt",
        "Jordan",
        "Lebanon",
        "Philippines",
        "Taiwan",
        "China",
        "United Kingdom",
        "United States",
        "France",
        "Germany",
        "Canada",
        "Australia"
    ],
    "GCC": [
        "United Arab Emirates",
        "Saudi Arabia",
        "Bahrain",
        "Kuwait",
        "Oman",
        "Qatar"
    ],
    "DIAL": [
        {
            "v": "+971",
            "l": "UAE (+971)"
        },
        {
            "v": "+91",
            "l": "IND (+91)"
        },
        {
            "v": "+966",
            "l": "KSA (+966)"
        },
        {
            "v": "+44",
            "l": "UK (+44)"
        },
        {
            "v": "+1",
            "l": "US (+1)"
        },
        {
            "v": "+886",
            "l": "TWN (+886)"
        }
    ],
    "ROLES": [
        "General Manager",
        "Director",
        "Secretary",
        "Shareholder",
        "Legal Representative"
    ],
    "QUESTIONS": [
        {
            "key": "entity",
            "title": "What are you setting up?",
            "help": "This decides most of your application - who you appoint and whether you declare share capital.",
            "options": [
                {
                    "v": "fzllc",
                    "label": "Free zone company (FZ-LLC)",
                    "icon": "building",
                    "desc": "A new limited liability company owned by one or more shareholders - individuals or companies.",
                    "legal": "FZ-LLC",
                    "adds": [
                        "Share capital & ownership",
                        "Beneficial owners"
                    ]
                },
                {
                    "v": "branch-uae",
                    "label": "Branch of a UAE company",
                    "icon": "layers",
                    "desc": "A branch of a company already licensed in the UAE (mainland or another free zone). No share capital of its own.",
                    "legal": "Branch of a UAE company",
                    "adds": [
                        "Parent company details"
                    ]
                },
                {
                    "v": "branch-foreign",
                    "label": "Branch of a foreign company",
                    "icon": "globe",
                    "desc": "A branch of a company registered outside the UAE. Parent documents must be attested (uploaded in Stage 2).",
                    "legal": "Branch of a foreign company",
                    "adds": [
                        "Parent company details"
                    ]
                }
            ]
        },
        {
            "key": "holders",
            "title": "Who will own the company?",
            "help": "Companies as shareholders must be traced to the people who ultimately control them.",
            "when": {
                "entity": [
                    "fzllc"
                ]
            },
            "options": [
                {
                    "v": "individuals",
                    "label": "Individuals only",
                    "icon": "users",
                    "desc": "Every shareholder is a person."
                },
                {
                    "v": "corporates",
                    "label": "Companies only",
                    "icon": "building",
                    "desc": "Every shareholder is a company."
                },
                {
                    "v": "mixed",
                    "label": "Individuals and companies",
                    "icon": "pie",
                    "desc": "A mix of people and companies."
                }
            ]
        },
        {
            "key": "facility",
            "title": "What kind of space do you need?",
            "help": "Your space decides which activities you can hold.",
            "options": [
                {
                    "v": "flexi",
                    "label": "Flexi desk",
                    "icon": "grid",
                    "desc": "Shared workspace. Limited activities."
                },
                {
                    "v": "office",
                    "label": "Private office",
                    "icon": "building",
                    "desc": "Dedicated office for your team."
                },
                {
                    "v": "production",
                    "label": "Production facility",
                    "icon": "monitor",
                    "desc": "Studio, stage or production space.",
                    "adds": [
                        "Facility details"
                    ]
                }
            ]
        },
        {
            "key": "regulated",
            "title": "Will you carry out regulated media activities?",
            "help": "Broadcasting, news publishing, cinema exhibition and similar activities need approval from the media regulator before your licence is issued.",
            "options": [
                {
                    "v": "no",
                    "label": "No",
                    "icon": "check-circle",
                    "desc": "General media activities only."
                },
                {
                    "v": "yes",
                    "label": "Yes",
                    "icon": "shield",
                    "desc": "At least one activity needs regulator approval (uploaded in Stage 2)."
                }
            ]
        }
    ],
    "FACILITY_LABEL": {
        "flexi": "Flexi desk",
        "office": "Private office",
        "production": "Production facility"
    },
    "DOCUMENT_DEFAULTS": {
        "accept": [
            "pdf",
            "png",
            "jpg"
        ],
        "maxSizeMb": 5
    },
    "DEFINITION": {
        "key": "company-registration",
        "title": "Company Registration",
        "sections": [
            {
                "key": "ownership",
                "title": "Ownership & Control",
                "desc": "Shareholding, then the people who ultimately own it",
                "steps": [
                    "shares",
                    "ubo"
                ]
            }
        ],
        "numbering": {
            "pad": 2,
            "separator": "."
        },
        "steps": [
            {
                "key": "setup",
                "title": "Set up your application",
                "desc": "A few answers that shape the rest",
                "type": "drivers",
                "intro": "Answer these first - they decide which steps and sections your application needs. You can change them later; we’ll show you exactly what changes. Documents come later, in Stage 2, once Stage 1 is approved."
            },
            {
                "key": "initial",
                "title": "Company Information",
                "desc": "Names and website",
                "type": "form",
                "sections": [
                    {
                        "key": "scope",
                        "title": "Company scope",
                        "alert": {
                            "kind": "info",
                            "linkLabel": "View the guidelines on company and branch names",
                            "linkAct": "guidelines",
                            "text": ". Your business activities are limited to the office type you select."
                        }
                    },
                    {
                        "key": "branchName",
                        "title": "Branch name",
                        "when": {
                            "entity": [
                                "branch-uae",
                                "branch-foreign"
                            ]
                        },
                        "alert": {
                            "kind": "info",
                            "text": "A branch uses its parent company’s name exactly, followed by “(Branch)” - so no name approval or reservation is needed. Translations are added by the Authority."
                        },
                        "fields": [
                            {
                                "name": "branchName",
                                "label": "Branch name",
                                "type": "text",
                                "readOnly": true,
                                "span": 2,
                                "derived": "branch",
                                "placeholder": "Enter the parent company’s legal name on the Parent Company step",
                                "help": "Set automatically from the parent company’s legal name (Parent Company step), followed by “(Branch)”."
                            }
                        ]
                    },
                    {
                        "key": "companyInfo",
                        "title": "Company information",
                        "fields": [
                            {
                                "name": "legalEntity",
                                "label": "Legal form",
                                "type": "text",
                                "readOnly": true,
                                "help": "Set by your answer in step 1 - change it there."
                            },
                            {
                                "name": "website",
                                "label": "Company website",
                                "type": "url",
                                "placeholder": "www.company.com"
                            }
                        ]
                    },
                    {
                        "key": "names",
                        "title": "Proposed names",
                        "when": {
                            "entity": [
                                "fzllc"
                            ]
                        },
                        "desc": "Provide two names in order of preference. The Arabic name is transliterated for you - review it, then check availability. Both names must be available to submit. The Authority approves and reserves one of them when it approves Stage 1.",
                        "fields": [
                            {
                                "name": "name1En",
                                "label": "Name 1 (English)",
                                "type": "text",
                                "required": true,
                                "placeholder": "e.g. Silverline Technologies FZ LLC",
                                "maxlength": 120,
                                "nameCheck": {
                                    "ar": "name1Ar",
                                    "label": "Name 1"
                                }
                            },
                            {
                                "name": "name1Ar",
                                "label": "Name 1 (Arabic)",
                                "type": "text",
                                "dir": "rtl",
                                "rule": "arabic",
                                "required": true,
                                "translitOf": "name1En"
                            },
                            {
                                "name": "name2En",
                                "label": "Name 2 (English)",
                                "type": "text",
                                "required": true,
                                "placeholder": "Alternative name",
                                "maxlength": 120,
                                "nameCheck": {
                                    "ar": "name2Ar",
                                    "label": "Name 2"
                                }
                            },
                            {
                                "name": "name2Ar",
                                "label": "Name 2 (Arabic)",
                                "type": "text",
                                "dir": "rtl",
                                "rule": "arabic",
                                "required": true,
                                "translitOf": "name2En"
                            }
                        ]
                    },
                    {
                        "key": "contact",
                        "title": "Contact & location",
                        "desc": "Where the Authority reaches you and where the company will operate.",
                        "fields": [
                            {
                                "name": "contactEmail",
                                "label": "Contact email",
                                "type": "email",
                                "required": true,
                                "default": "applicant@example.com",
                                "help": "Every update about your application is sent here."
                            },
                            {
                                "name": "contactMobile",
                                "label": "Contact mobile",
                                "type": "phone",
                                "required": true,
                                "dialField": "contactDial"
                            },
                            {
                                "name": "zone",
                                "label": "Operating zone",
                                "type": "select",
                                "required": true,
                                "options": [
                                    "Yas Creative Hub",
                                    "Khalifa Park",
                                    "Media Zone Annex"
                                ]
                            },
                            {
                                "name": "building",
                                "label": "Building",
                                "type": "select",
                                "required": true,
                                "optionsBy": {
                                    "field": "zone",
                                    "map": {
                                        "Yas Creative Hub": [
                                            "Building A",
                                            "Building B",
                                            "Building C",
                                            "Studio Block"
                                        ],
                                        "Khalifa Park": [
                                            "twofour54 Tower 1",
                                            "twofour54 Tower 2"
                                        ],
                                        "Media Zone Annex": [
                                            "Annex North",
                                            "Annex South"
                                        ]
                                    }
                                },
                                "placeholderBy": "Choose the operating zone first"
                            },
                            {
                                "name": "correspondenceLang",
                                "label": "Correspondence language",
                                "type": "radio",
                                "required": true,
                                "default": "English",
                                "span": 2,
                                "options": [
                                    {
                                        "v": "English"
                                    },
                                    {
                                        "v": "Arabic"
                                    }
                                ]
                            },
                            {
                                "name": "smsUpdates",
                                "label": "Text message updates",
                                "type": "checkbox",
                                "text": "Also send status updates by SMS to the contact mobile."
                            },
                            {
                                "name": "smsLanguage",
                                "label": "SMS language",
                                "type": "select",
                                "required": true,
                                "options": [
                                    "English",
                                    "Arabic"
                                ],
                                "showIf": {
                                    "field": "smsUpdates",
                                    "equals": true
                                }
                            }
                        ]
                    }
                ]
            },
            {
                "key": "activities",
                "title": "Business Activities",
                "desc": "Licensed activities and main activity",
                "type": "form",
                "assumed": true,
                "intro": "Choose the activities you plan to carry out and mark one of them as your main activity. Your first 5 activities are included; each additional activity is AED 1,000. Your space (chosen in step 1) limits what is available.",
                "sections": [
                    {
                        "key": "activities",
                        "title": "Business activities",
                        "desc": "Filter by category or search, add the activities you need, then choose one main activity.",
                        "fields": [
                            {
                                "name": "activities",
                                "label": "Business activities",
                                "type": "activities",
                                "required": true,
                                "span": 2
                            }
                        ]
                    }
                ]
            },
            {
                "key": "parent",
                "title": "Parent Company",
                "desc": "The company opening this branch",
                "type": "form",
                "when": {
                    "entity": [
                        "branch-uae",
                        "branch-foreign"
                    ]
                },
                "intro": "Tell us about the company that owns this branch. The branch has no share capital of its own - ownership is declared for the parent.",
                "sections": [
                    {
                        "key": "parent",
                        "title": "Parent company",
                        "fields": [
                            {
                                "name": "parentName",
                                "label": "Parent company legal name",
                                "type": "text",
                                "required": true,
                                "span": 2
                            },
                            {
                                "name": "parentCountry",
                                "label": "Country of registration",
                                "type": "select",
                                "required": true,
                                "options": [
                                    "United Arab Emirates",
                                    "Saudi Arabia",
                                    "Bahrain",
                                    "Kuwait",
                                    "Oman",
                                    "Qatar",
                                    "India",
                                    "Pakistan",
                                    "Egypt",
                                    "Jordan",
                                    "Lebanon",
                                    "Philippines",
                                    "Taiwan",
                                    "China",
                                    "United Kingdom",
                                    "United States",
                                    "France",
                                    "Germany",
                                    "Canada",
                                    "Australia"
                                ],
                                "when": {
                                    "entity": [
                                        "branch-foreign"
                                    ]
                                }
                            },
                            {
                                "name": "parentEmirate",
                                "label": "Emirate / free zone of registration",
                                "type": "select",
                                "required": true,
                                "options": [
                                    "Abu Dhabi (mainland)",
                                    "Dubai (mainland)",
                                    "Sharjah (mainland)",
                                    "ADGM",
                                    "DIFC",
                                    "Dubai Media City",
                                    "Other free zone"
                                ],
                                "when": {
                                    "entity": [
                                        "branch-uae"
                                    ]
                                }
                            },
                            {
                                "name": "parentRegNo",
                                "label": "Registration / licence number",
                                "type": "text",
                                "required": true
                            },
                            {
                                "name": "parentIncorporated",
                                "label": "Date of incorporation",
                                "type": "date",
                                "required": true,
                                "maxToday": true
                            },
                            {
                                "name": "parentLegalForm",
                                "label": "Legal form",
                                "type": "text",
                                "required": true,
                                "placeholder": "e.g. Private limited company",
                                "when": {
                                    "entity": [
                                        "branch-foreign"
                                    ]
                                }
                            },
                            {
                                "name": "parentAddress",
                                "label": "Registered address",
                                "type": "textarea",
                                "required": true,
                                "minlength": 10
                            }
                        ]
                    },
                    {
                        "key": "parentUbos",
                        "title": "Beneficial owners of the parent",
                        "desc": "People who own or control 25% or more of the parent, directly or indirectly.",
                        "fields": [
                            {
                                "name": "parentUbos",
                                "label": "Name, nationality and % held for each beneficial owner",
                                "type": "textarea",
                                "required": true,
                                "placeholder": "e.g. Jane Doe, United Kingdom, 60%"
                            }
                        ]
                    }
                ]
            },
            {
                "key": "officers",
                "title": "Company Officers",
                "desc": "People appointed to run the company",
                "type": "officers",
                "when": {
                    "entity": [
                        "fzllc",
                        "branch-uae",
                        "branch-foreign"
                    ]
                },
                "titleBy": {
                    "branch-uae": "Branch Officers",
                    "branch-foreign": "Branch Officers"
                },
                "roleRulesBy": {
                    "fzllc": [
                        [
                            "General Manager",
                            1,
                            "General Manager"
                        ],
                        [
                            "Director",
                            2,
                            "At least 2 Directors"
                        ],
                        [
                            "Secretary",
                            1,
                            "Secretary"
                        ]
                    ],
                    "branch-uae": [
                        [
                            "General Manager",
                            1,
                            "Branch manager (General Manager)"
                        ],
                        [
                            "Legal Representative",
                            1,
                            "Legal representative"
                        ]
                    ],
                    "branch-foreign": [
                        [
                            "General Manager",
                            1,
                            "Branch manager (General Manager)"
                        ],
                        [
                            "Legal Representative",
                            1,
                            "Legal representative"
                        ]
                    ]
                }
            },
            {
                "key": "shares",
                "title": "Share Capital & Ownership",
                "desc": "Share classes, shareholders and owners",
                "type": "share-capital",
                "when": {
                    "entity": [
                        "fzllc"
                    ]
                }
            },
            {
                "key": "ubo",
                "title": "Ultimate Beneficial Owner",
                "desc": "Identified from the ownership structure",
                "type": "ubo",
                "when": {
                    "entity": [
                        "fzllc"
                    ]
                }
            },
            {
                "key": "facility",
                "title": "Facility Details",
                "desc": "Your production space",
                "type": "form",
                "when": {
                    "facility": [
                        "production"
                    ]
                },
                "sections": [
                    {
                        "key": "facility",
                        "title": "Production facility",
                        "fields": [
                            {
                                "name": "facilityUse",
                                "label": "Main use",
                                "type": "select",
                                "required": true,
                                "options": [
                                    "Film / TV studio",
                                    "Sound stage",
                                    "Recording studio",
                                    "Post-production suite",
                                    "Set construction / props workshop"
                                ]
                            },
                            {
                                "name": "facilitySize",
                                "label": "Floor area (sq m)",
                                "type": "number",
                                "required": true,
                                "min": 1
                            },
                            {
                                "name": "facilityHazard",
                                "label": "Will you use pyrotechnics, open flame or hazardous materials?",
                                "type": "radio",
                                "required": true,
                                "span": 2,
                                "options": [
                                    {
                                        "v": "No"
                                    },
                                    {
                                        "v": "Yes",
                                        "d": "A civil defence approval is required"
                                    }
                                ]
                            }
                        ]
                    }
                ]
            },
            {
                "key": "review",
                "title": "Review & Declaration",
                "desc": "Check Stage 1 before submitting",
                "type": "review",
                "assumed": true
            },
            {
                "key": "payment",
                "title": "Payment & Submission",
                "desc": "Pay the NER fee and submit Stage 1",
                "type": "payment",
                "assumed": true
            },
            {
                "key": "docgen",
                "title": "Document Generation",
                "desc": "Generate, sign, notarise and upload",
                "type": "doc-generation",
                "stage": 2,
                "intro": "Your documents are generated from your approved company name (for a branch, the parent’s name) and the details approved in Stage 1. Download them, have them signed and notarised, then upload the notarised copies here - or ask the Authority’s notary to do it for you."
            },
            {
                "key": "approvals",
                "title": "Regulatory Approvals",
                "desc": "Media regulator approval",
                "type": "documents",
                "stage": 2,
                "when": {
                    "regulated": [
                        "yes"
                    ]
                },
                "intro": "Regulated media activities need the media regulator’s approval before your licence is issued.",
                "uploads": [
                    {
                        "key": "regApproval",
                        "label": "Media regulator approval / NOC",
                        "required": true,
                        "description": "Approval letter for each regulated activity."
                    },
                    {
                        "key": "contentPolicy",
                        "label": "Editorial or content policy",
                        "required": true,
                        "description": "How you will meet the media content standards."
                    }
                ]
            },
            {
                "key": "documents",
                "title": "Supporting Documents",
                "desc": "Lease, agreements and other documents",
                "type": "documents",
                "stage": 2,
                "intro": "Upload the supporting documents for your company. Your generated documents (Articles of Association, resolutions, powers of attorney) are handled in Document Generation.",
                "uploads": [
                    {
                        "key": "corpDocs",
                        "label": "Corporate shareholder documents",
                        "required": true,
                        "when": {
                            "entity": [
                                "fzllc"
                            ],
                            "holders": [
                                "corporates",
                                "mixed"
                            ]
                        },
                        "description": "For each corporate shareholder: certificate of incorporation, register of members and a board resolution approving the investment. Attested if issued outside the UAE."
                    },
                    {
                        "key": "parentLicence",
                        "label": "Parent company trade licence",
                        "required": true,
                        "when": {
                            "entity": [
                                "branch-uae",
                                "branch-foreign"
                            ]
                        },
                        "description": "Current licence or certificate of incorporation of the parent."
                    },
                    {
                        "key": "branchResolution",
                        "label": "Board resolution to open the branch",
                        "required": true,
                        "when": {
                            "entity": [
                                "branch-uae",
                                "branch-foreign"
                            ]
                        },
                        "description": "Resolution of the parent’s board appointing the branch manager."
                    },
                    {
                        "key": "parentAoa",
                        "label": "Parent memorandum & articles",
                        "required": true,
                        "when": {
                            "entity": [
                                "branch-uae",
                                "branch-foreign"
                            ]
                        },
                        "description": "Constitutional documents of the parent company."
                    },
                    {
                        "key": "goodStanding",
                        "label": "Certificate of good standing (attested)",
                        "required": true,
                        "when": {
                            "entity": [
                                "branch-foreign"
                            ]
                        },
                        "description": "Issued within the last 3 months, attested by the UAE embassy and the Ministry of Foreign Affairs."
                    },
                    {
                        "key": "lease",
                        "label": "Signed Lease Copy",
                        "required": true,
                        "when": {
                            "facility": [
                                "office",
                                "production"
                            ]
                        },
                        "description": "Signed lease or office allocation agreement."
                    },
                    {
                        "key": "flexiAgreement",
                        "label": "Flexi desk agreement",
                        "required": true,
                        "when": {
                            "facility": [
                                "flexi"
                            ]
                        },
                        "description": "Signed flexi desk membership agreement."
                    },
                    {
                        "key": "civilDefence",
                        "label": "Civil defence approval",
                        "required": true,
                        "when": {
                            "facility": [
                                "production"
                            ],
                            "facilityHazard": [
                                "Yes"
                            ]
                        },
                        "description": "Needed for pyrotechnics, open flame or hazardous materials."
                    },
                    {
                        "key": "twofour54",
                        "label": "twofour54 Agreement",
                        "required": true,
                        "description": "Signed twofour54 agreement."
                    },
                    {
                        "key": "additional",
                        "label": "Additional Document",
                        "required": false,
                        "description": "Any other supporting document.",
                        "maxSizeMb": 10
                    }
                ]
            }
        ]
    },
    "NAME_APPROVAL": {
        "authority": "Registrar of Companies",
        "appliesTo": [
            "fzllc"
        ],
        "reservationDays": 60
    },
    "NOTARIZATION_SERVICE": {
        "code": "ONB-NT-002",
        "name": "Document Notarization",
        "processingTime": "2–3 working days",
        "description": "The Authority’s notary signs and notarises your generated documents and returns them to this application - no need to upload them yourself.",
        "activeStatuses": [
            "Submitted",
            "Select a slot",
            "Appointment booked",
            "In progress"
        ],
        "slotCount": 3,
        "slotVenue": "Notary office · Authority headquarters, Ground floor",
        "slotDuration": "30 minutes",
        "slotNote": "An authorised signatory must attend in person with their original passport. Bring the signed documents."
    },
    "OFFICER_FIELDS": [
        {
            "name": "name",
            "label": "Full name (as in passport)",
            "type": "text",
            "required": true,
            "span": 2
        },
        {
            "name": "roles",
            "label": "Roles",
            "type": "checkboxes",
            "required": true,
            "options": [
                "General Manager",
                "Director",
                "Secretary",
                "Shareholder",
                "Legal Representative"
            ]
        },
        {
            "name": "mobile",
            "label": "Mobile number",
            "type": "phone",
            "required": true,
            "dialField": "dial"
        },
        {
            "name": "email",
            "label": "Email address",
            "type": "email",
            "required": true
        },
        {
            "name": "passport",
            "label": "Passport number",
            "type": "text",
            "required": true,
            "rule": "passport"
        },
        {
            "name": "nationality",
            "label": "Nationality",
            "type": "select",
            "required": true,
            "options": [
                "United Arab Emirates",
                "Saudi Arabia",
                "Bahrain",
                "Kuwait",
                "Oman",
                "Qatar",
                "India",
                "Pakistan",
                "Egypt",
                "Jordan",
                "Lebanon",
                "Philippines",
                "Taiwan",
                "China",
                "United Kingdom",
                "United States",
                "France",
                "Germany",
                "Canada",
                "Australia"
            ]
        }
    ],
    "UBO_FIELDS": [
        {
            "name": "name",
            "label": "Full name",
            "type": "text",
            "required": true
        },
        {
            "name": "nationality",
            "label": "Nationality",
            "type": "select",
            "required": true,
            "options": [
                "United Arab Emirates",
                "Saudi Arabia",
                "Bahrain",
                "Kuwait",
                "Oman",
                "Qatar",
                "India",
                "Pakistan",
                "Egypt",
                "Jordan",
                "Lebanon",
                "Philippines",
                "Taiwan",
                "China",
                "United Kingdom",
                "United States",
                "France",
                "Germany",
                "Canada",
                "Australia"
            ]
        },
        {
            "name": "passport",
            "label": "Passport number",
            "type": "text",
            "required": true,
            "rule": "passport"
        },
        {
            "name": "share",
            "label": "Effective ownership (%)",
            "type": "number",
            "min": 0,
            "max": 100,
            "help": "Leave blank if control is not through ownership."
        },
        {
            "name": "basis",
            "label": "Basis of ownership or control",
            "type": "radio",
            "required": true,
            "span": 2,
            "options": [
                {
                    "v": "Control by other means",
                    "d": "Controls the company without 25% ownership"
                },
                {
                    "v": "Senior managing official",
                    "d": "Where no natural person can otherwise be identified"
                }
            ]
        }
    ],
    "PAYMENT_FIELD": {
        "name": "paymentMethod",
        "label": "How would you like to pay?",
        "type": "radio",
        "required": true,
        "span": 2,
        "options": [
            {
                "v": "Online Payment",
                "d": "Card or Apple Pay on the secure payment gateway - request is processed immediately"
            },
            {
                "v": "Wire Transfer",
                "d": "Pay by bank wire transfer against the invoice in Payments; processing starts once the payment is received"
            }
        ]
    },
    "PRICING": {
        "currency": "AED",
        "vatRate": 0,
        "note": "Only the NER fee and any activities beyond the first five are payable now. The licence fee is waived for the first year.",
        "nerFee": 10,
        "nerLabel": "NER fee",
        "licence": {
            "fzllc": 15000,
            "branch-uae": 12000,
            "branch-foreign": 12000
        },
        "licenceLabel": {
            "fzllc": "Licence fee (FZ-LLC) - first year",
            "branch-uae": "Licence fee (branch) - first year",
            "branch-foreign": "Licence fee (branch) - first year"
        },
        "licenceWaivedYears": 1,
        "includedActivities": 5,
        "extraActivity": 1000
    },
    "ACTIVITIES": [
        {
            "name": "Advertising",
            "category": "General Media",
            "desc": "Providing all types of advertising services to third parties including, but not limited to PR, marketing, sales promotion, media planning and buying, placement, production and design of advertising material (e.g. banners, flyers, billboards, display structures, panels, campaigns, direct mail, digital)."
        },
        {
            "name": "Animation",
            "category": "General Media",
            "desc": "Creating, developing and providing animated content or digital art for use in formats including, but not limited to video and computer games, films, TV shows, commercials, documentaries and advertisements."
        },
        {
            "name": "Branding",
            "category": "General Media",
            "desc": "Providing branding services to third parties including, but not limited to designing, creating, planning, launching, implementing and managing corporate/consumer brand strategies, brands and identities, and providing other general branding consultancy."
        },
        {
            "name": "Content Sale and Distribution",
            "category": "General Media",
            "desc": "Managing, selling and/or distributing the rights to content (e.g. television series, film, publications) to commercial third parties (e.g. television channels, television networks, online streaming platforms, publishers) but not including sale/distribution/dissemination of content directly to the public. The content may be created by the distributor itself, or by a third party."
        },
        {
            "name": "Content Management Services",
            "category": "General Media",
            "desc": "Providing library and/or archive services including collecting, managing, processing, storing and distributing documents, audio-visual material, digital content and any other material relating to the media industry."
        },
        {
            "name": "Content Portal – Classifieds/Listings Aggregator",
            "category": "General Media",
            "desc": "Web/mobile platform, which aggregates the listings of third parties (i.e. not the web/mobile platform owners’ own goods or services). The platform has search functionality but does not have the ability to make in-platform purchases and there is no payment gateway allowing for purchases directly through the platform."
        },
        {
            "name": "Content Portal – Content App/Website",
            "category": "General Media",
            "desc": "A content rich software application/website which aggregates a variety of information and content (e.g. text, photos, graphics, videos etc.) about a specific subject matter or for a specific purpose to make the content accessible to the public in a clear, easy and organized way. Typically there is a subscription element, which may be with or without a subscription fee. In app purchases may be permitted, but this is incidental to the core purpose of the app/website. The app/website is not supporting a physical business; it is an independent business in itself, solely operating through the app/website."
        },
        {
            "name": "Content Portal – Online Comparison Platform",
            "category": "General Media",
            "desc": "Web/mobile based price analysis tool that allows a customer to use an online search engine to find and compare products and/or services using selected criteria e.g. price, features, reviews, ratings etc. The platform aggregates listings of products and/or services from different retailers but does not directly sell the products itself. The platform typically does not have the functionality to make in-platform purchases (i.e. there is no payment gateway) but instead links the customer with the third party retailer."
        },
        {
            "name": "Digital Content Production",
            "category": "General Media",
            "sample": true,
            "desc": "Producing digital content such as video, audio, graphics and interactive media for online channels and third-party clients."
        },
        {
            "name": "Film Production",
            "category": "Film & TV",
            "sample": true,
            "desc": "Developing, financing and producing feature films, short films and documentaries, including pre-production, filming and post-production."
        },
        {
            "name": "TV Programme Production",
            "category": "Film & TV",
            "sample": true,
            "desc": "Producing television programmes, series and formats for broadcasters and streaming platforms."
        },
        {
            "name": "Post-Production Services",
            "category": "Film & TV",
            "sample": true,
            "desc": "Editing, colour grading, visual effects, sound design and mastering services for film, TV and digital content."
        },
        {
            "name": "Game Development",
            "category": "Gaming",
            "sample": true,
            "desc": "Designing, developing and publishing video games for console, PC and mobile platforms."
        },
        {
            "name": "Esports Event Management",
            "category": "Gaming",
            "sample": true,
            "desc": "Organising and managing competitive gaming tournaments, leagues and related live events."
        },
        {
            "name": "Book Publishing",
            "category": "Publishing",
            "sample": true,
            "desc": "Publishing books and e-books in print and digital formats, including editing, design and distribution."
        },
        {
            "name": "Magazine & Periodical Publishing",
            "category": "Publishing",
            "sample": true,
            "desc": "Publishing magazines, journals and periodicals in print and online."
        },
        {
            "name": "Music Production",
            "category": "Music",
            "sample": true,
            "desc": "Recording, producing, mixing and mastering music for artists, labels and media projects."
        }
    ],
    "STEP_GUIDE": {
        "docgen": "docgen",
        "initial": "names",
        "activities": "activities",
        "officers": "officers",
        "shares": "ownership",
        "ubo": "ownership",
        "documents": "documents",
        "payment": "processing"
    }
};
export default JOURNEY;
