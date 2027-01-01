import { describe, expect, it } from "vitest";
import {
  buildJobTitleTermGroups,
  buildJobTitleTermPlans,
  buildPhraseCollapsedGroups,
  classifyTextSearchKind,
  correctedRoleTypoQuery,
  correctedRoleWord,
  jobTitleTermPattern,
  normalizeTitleText,
  rankJobTitleWithSynonyms,
  stripRoleAtConnector,
} from "./jobTitleTerms";

describe("shared/jobTitleTerms (P0-title-search, D-500)", () => {
  it("folds hyphens and spaces across compound terms", () => {
    const groups = buildJobTitleTermGroups("front-end developer");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toEqual(expect.arrayContaining(["frontend", "front end", "front-end"]));
    expect(groups[1]).toEqual(expect.arrayContaining(["developer", "engineer", "dev"]));

    expect(rankJobTitleWithSynonyms("Frontend Engineer", ["Remote"], "front-end developer")).toBe(3);
    expect(rankJobTitleWithSynonyms("Front-End Developer", ["Remote"], "frontend engineer")).toBe(3);
    expect(rankJobTitleWithSynonyms("Full Stack Engineer", ["Remote"], "fullstack dev")).toBe(3);
  });

  it.each([
    ["frontend developer", "Frontend Engineer"],
    ["sde 2", "Software Engineer II"],
    ["sde 2", "Software Development Engineer 2"],
    ["sr product manager", "Senior Product Manager"],
    ["sr pm", "Senior Product Manager"],
    ["jr qa engineer", "Junior Quality Assurance Developer"],
    ["ml engineer", "Machine Learning Engineer"],
    ["ai researcher", "Artificial Intelligence Researcher"],
    ["ux", "Product Designer"],
    ["ba", "Business Analyst"],
    ["hr mgr", "People Manager"],
  ])("matches reviewed synonyms: %j -> %j", (query, title) => {
    expect(rankJobTitleWithSynonyms(title, ["Remote"], query)).toBeDefined();
  });

  it("ranks whole-phrase matches ahead of all-words-in-order and all-words-anywhere", () => {
    const exact = rankJobTitleWithSynonyms("Frontend Developer", ["Remote"], "frontend developer");
    const contains = rankJobTitleWithSynonyms("Senior Frontend Developer", ["Remote"], "frontend developer");
    const inOrder = rankJobTitleWithSynonyms("Senior Frontend Engineer", ["Remote"], "frontend developer");
    const reversed = rankJobTitleWithSynonyms("Engineer, Web Frontend", ["Remote"], "frontend developer");

    expect(exact).toBe(0);
    expect(contains).toBe(2);
    expect(inOrder).toBe(3);
    expect(reversed).toBe(4);
  });

  it("keeps 'software engineer' (SOFEL) and 'sales' (Salesforce) as job-title while keeping 'Stripe' and 'Zeta' as company-name", () => {
    expect(
      classifyTextSearchKind("software engineer", 0, [{ name: "SOFEL" }]),
    ).toBe("job-title");
    expect(
      classifyTextSearchKind("sales", 0, [{ name: "Salesforce" }]),
    ).toBe("job-title");
    expect(
      classifyTextSearchKind("Stripe", 1, []),
    ).toBe("company-name");
    expect(
      classifyTextSearchKind("zeta", 0, [{ name: "Zeta" }]),
    ).toBe("company-name");
    expect(
      classifyTextSearchKind("razorp", 0, [{ name: "Razorpay" }]),
    ).toBe("company-name");
  });
  it("SEARCH-job-title-word-company (D-802): keeps a job-title word as job-title when directory matches are only prefix/contains, but company-name on an exact directory match", () => {
    expect(classifyTextSearchKind("sales", 1, [], 0)).toBe("job-title");
    expect(classifyTextSearchKind("data", 2, [], 0)).toBe("job-title");
    expect(classifyTextSearchKind("intern", 1, [], 0)).toBe("job-title");
    expect(classifyTextSearchKind("sales", 1, [], 1)).toBe("company-name");
    expect(classifyTextSearchKind("Stripe", 1, [], 1)).toBe("company-name");
    expect(classifyTextSearchKind("wip", 1, [], 0)).toBe("company-name");
  });
});

describe("shared/jobTitleTerms: a term is a word, never letters inside another word (D-500 follow-up)", () => {
  const rank = (title: string, query: string, companyName?: string) => rankJobTitleWithSynonyms(title, [], query, companyName);

  it.each([
    ["pm", "Manager, Sales Development - GCP"],
    ["pm", "Senior Leadership Development Manager"],
    ["pm", "PMO Analyst"],
    ["hr", "Threat Investigator Team Lead"],
    ["hr", "Three Sixty Lead"],
    ["ba", "Backend Engineer, Link"],
    ["ai", "Maintenance Technician"],
    ["ml", "HTML Email Developer"],
    ["ii", "Hawaii Field Lead"],
    ["2", "L2 Support Engineer"],
    ["test", "Latest Offers Manager"],
    ["dev", "Codev Partner"],
    ["ngineer", "Software Engineer"],
  ])("%j does not find %j", (query, title) => {
    expect(rank(title, query)).toBeUndefined();
  });

  it.each([
    ["pm", "Sr. PM, Payments", 2],
    ["pm", "PM", 0],
    ["pm", "Product Manager, Payment Methods, EMEA", 3],
    ["hr", "Senior HR Business Partner", 2],
    ["hr", "Senior People Partner", 3],
    ["ai", "Staff Software Engineer - AI, Developer Experience", 2],
    ["2", "Software Engineer 2", 2],
    ["2", "Software Engineer II, Android", 3],
    ["engineer", "Engineering Manager", 1],
    ["test", "Testing Lead", 1],
    ["dev", "Developer Advocate", 1],
  ] as const)("%j finds %j at rank %i", (query, title, expected) => {
    expect(rank(title, query)).toBe(expected);
  });

  it("reads a place the same way: a word of the place, never letters inside one", () => {
    const place = (query: string, ...locations: string[]) => rankJobTitleWithSynonyms("Accountant", locations, query);
    expect(place("us", "US")).toBe(5);
    expect(place("us", "Austin")).toBeUndefined();
    expect(place("us", "Brussels")).toBeUndefined();
    expect(place("ba", "San Francisco Bay Area")).toBeUndefined();
    expect(place("ny", "NY - New York City")).toBe(5);
    expect(place("ny", "Sunnyvale")).toBeUndefined();
    expect(place("bengaluru", "Bengaluru")).toBe(5);
    expect(place("san fran", "San Francisco")).toBe(5);
    expect(place("york", "New York")).toBe(5);
    expect(place("ork", "New York")).toBeUndefined();
    expect(place("london", "GB-London")).toBe(5);
    expect(place("remote", "Remote - EMEA")).toBe(5);
  });

  it("keeps the plain whole-phrase match for a search in a script without letter case", () => {
    expect(rank("सॉफ्टवेयर इंजीनियर", "इंजीनियर")).toBe(2);
    expect(rank("Software Engineer", "इंजीनियर")).toBeUndefined();
  });

  it("counts a whole word of the company's name for a term the title does not say", () => {
    expect(rank("Frontend Engineer, Link", "stripe frontend engineer", "Stripe")).toBe(3);
    expect(rank("Frontend Engineer, Link", "frontend engineer stripe", "Stripe")).toBe(3);
    expect(rank("Senior Consultant", "korn ferry consultant", "Korn Ferry")).toBe(3);
    expect(rank("Sr. PM, Payments", "stripe product manager", "Stripe")).toBe(3);
    expect(rank("Complaints Analyst III", "coinbase", "Coinbase")).toBe(3);
    // Whole words only; only for the terms the name says; and never through a synonym.
    expect(rank("Complaints Analyst III", "coin analyst", "Coinbase")).toBeUndefined();
    expect(rank("Frontend Engineer, Link", "stripe designer", "Stripe")).toBeUndefined();
    expect(rank("Frontend Engineer, Link", "stripe frontend engineer", "Coinbase")).toBeUndefined();
    expect(rank("Account Executive", "developer", "Engineer Inc")).toBeUndefined();
    // Without a company name nothing changes.
    expect(rank("Frontend Engineer, Link", "stripe frontend engineer")).toBeUndefined();
  });

  it("keeps the typed words beside each group, in both readings of a search", () => {
    const plans = buildJobTitleTermPlans("sr product manager");
    expect(plans.map(plan => plan.map(group => group.typed))).toEqual([[["sr"], ["product"], ["manager"]], [["sr"], ["product", "manager"]]]);
    expect(plans[0]?.map(group => group.alternatives)).toEqual(buildJobTitleTermGroups("sr product manager"));
    expect(plans[1]?.map(group => group.alternatives)).toEqual(buildPhraseCollapsedGroups("sr product manager"));
    expect(buildJobTitleTermPlans("front-end developer").map(plan => plan.map(group => group.typed))).toEqual([[["frontend"], ["developer"]]]);
    expect(buildJobTitleTermPlans("   ")).toEqual([]);
    expect(buildJobTitleTermPlans("इंजीनियर")).toEqual([]);
  });
});

describe("shared/jobTitleTerms: a short role word ranks the role, not the start of another word (issue #3397)", () => {
  const rank = (title: string, query: string) => rankJobTitleWithSynonyms(title, [], query);

  it("reads dev as the role (Developer, Software Engineer, DevOps Engineer), never Development or Device", () => {
    expect(rank("Developer Advocate", "dev")).toBe(1);
    expect(rank("DevOps Engineer", "dev")).toBe(1);
    expect(rank("Software Engineer", "dev")).toBe(3);
    expect(rank("Sales Development Representative", "dev")).toBeUndefined();
    expect(rank("Business Development Representative", "dev")).toBeUndefined();
    expect(rank("Device Safety & Risk Operations Fraud Specialist - Toronto", "dev")).toBeUndefined();
  });

  it("keeps the dev synonym out of sales development roles for developer and engineer", () => {
    expect(rank("Developer Advocate", "developer")).toBe(1);
    expect(rank("Software Engineer", "developer")).toBe(3);
    expect(rank("Sales Development Representative", "developer")).toBeUndefined();
    expect(rank("Business Development Representative", "developer")).toBeUndefined();
    expect(rank("Device Safety & Risk Operations Fraud Specialist - Toronto", "developer")).toBeUndefined();
    expect(rank("Sales Development Representative", "engineer")).toBeUndefined();
  });

  it("reads design as design or designer, never as Designated", () => {
    expect(rank("Design Engineer", "design")).toBe(1);
    expect(rank("Designer", "design")).toBe(1);
    expect(rank("Product Designer", "design")).toBe(2);
    expect(rank("Senior Designated Support Engineer", "design")).toBeUndefined();
    expect(rank("Designated Driver", "design")).toBeUndefined();
  });

  // BUG-7438: "intern" was read as the start of any word, so it listed Internal Audit and International Sales roles
  // (292 of 1,374 live results), and "internship" missed every title written "Intern" or "Interns".
  it("reads intern as an intern or internship role, never Internal or International", () => {
    for (const query of ["intern", "interns", "internship"]) {
      expect(rank("Software Engineering Intern", query), query).toBeDefined();
      expect(rank("Interns - Marketing", query), query).toBeDefined();
      expect(rank("Summer Internship 2026", query), query).toBeDefined();
      expect(rank("Data Science Internships", query), query).toBeDefined();
      expect(rank("[SO] Internship_Translation Support", query), query).toBeDefined();
      expect(rank("Staff, Internal Audit", query), query).toBeUndefined();
      expect(rank("Software Engineer, Internal AI Tools", query), query).toBeUndefined();
      expect(rank("International Sales Manager", query), query).toBeUndefined();
      expect(rank("Internationalization Engineer", query), query).toBeUndefined();
    }
    expect(rank("Intern", "intern")).toBe(0);
    expect(rank("Internship", "internship")).toBe(0);
  });

  // BUG-7477: a role word read as the start of any word listed a different job: "mechanic" gave Mechanical
  // Engineers (346 of 367 live results), "office" gave Chief Technology Officers (131 of 303), "care" gave
  // Career roles (62 of 219) and "bar" gave titles naming Barcelona, Bareilly and Barueri.
  it("reads mechanic, office, care and bar as their own roles, never Mechanical, Officer, Career or a place name", () => {
    for (const query of ["mechanic", "mechanics"]) {
      expect(rank("Diesel Mechanic", query), query).toBeDefined();
      expect(rank("Aircraft Mechanics - Night Shift", query), query).toBeDefined();
      expect(rank("Senior Mechanical Design Engineer", query), query).toBeUndefined();
      expect(rank("Engineer I, Mechanical", query), query).toBeUndefined();
    }
    for (const query of ["office"]) {
      expect(rank("Office Manager", query), query).toBeDefined();
      expect(rank("Front Office Assistant", query), query).toBeDefined();
      expect(rank("Back Offices Analyst", query), query).toBeDefined();
      expect(rank("Chief Technology Officer", query), query).toBeUndefined();
      expect(rank("Security Officer", query), query).toBeUndefined();
    }
    for (const query of ["care"]) {
      expect(rank("Home Care Assistant", query), query).toBeDefined();
      expect(rank("Carer - Live In", query), query).toBeDefined();
      expect(rank("Caregiver (Part Time)", query), query).toBeDefined();
      expect(rank("Career Advisor", query), query).toBeUndefined();
      expect(rank("Careers Events Coordinator", query), query).toBeUndefined();
    }
    for (const query of ["bar"]) {
      expect(rank("Bar Supervisor", query), query).toBeDefined();
      expect(rank("Bartender", query), query).toBeDefined();
      expect(rank("Barback - Weekends", query), query).toBeDefined();
      expect(rank("Software Engineer - Barcelona", query), query).toBeUndefined();
      expect(rank("Junior ASM - QR - Bareilly", query), query).toBeUndefined();
      expect(rank("Store Associate, Barueri", query), query).toBeUndefined();
    }
    expect(rank("Mechanic", "mechanic")).toBe(0);
    expect(rank("Office Manager", "office")).toBeDefined();
  });

  // BUG-7490: car, art, pet, law, fire, web and tax were read as the start of any word: live "car" gave Care
  // (153), Career (53), Card/Cards (40) and Carolina (20) of 382 results, "art" gave Artificial (39) of 78,
  // "pet" gave Petaling Jaya, Petaluma and St. Pete of 8, "law" gave Lawrence/Lawton/Lawful of 57, "fire" gave
  // Firefly/Firewall/Fireworks of 26, "web" gave Webex/WebLogic/WebRTC of 159 and "tax" gave Taxonomy of 154.
  it("reads car, art, pet, law, fire, web and tax as their own words, never Care, Artificial, Petaling, Lawrence, Firefly, Webex or Taxonomy", () => {
    for (const query of ["car", "cars"]) {
      expect(rank("Car Driver", query), query).toBeDefined();
      expect(rank("Cars Sales Executive", query), query).toBeDefined();
      expect(rank("Care Assistant", query), query).toBeUndefined();
      expect(rank("Career Advisor", query), query).toBeUndefined();
      expect(rank("Card Operations Analyst", query), query).toBeUndefined();
      expect(rank("Software Engineer - Carolina", query), query).toBeUndefined();
      expect(rank("Store Associate, Carlsbad", query), query).toBeUndefined();
    }
    for (const query of ["art", "arts", "artist"]) {
      expect(rank("Art Director", query), query).toBeDefined();
      expect(rank("Arts Instructor", query), query).toBeDefined();
      expect(rank("Artist", query), query).toBeDefined();
      expect(rank("Artificial Intelligence Engineer", query), query).toBeUndefined();
      expect(rank("Artifact Storage Engineer", query), query).toBeUndefined();
      expect(rank("Artemis Systems Engineer", query), query).toBeUndefined();
    }
    for (const query of ["pet", "pets"]) {
      expect(rank("Pet Groomer", query), query).toBeDefined();
      expect(rank("Pets Hotel Attendant", query), query).toBeDefined();
      expect(rank("Warehouse Lead - Petaling Jaya", query), query).toBeUndefined();
      expect(rank("Shift Supervisor - Petaluma", query), query).toBeUndefined();
      expect(rank("Line Cook - St. Pete", query), query).toBeUndefined();
      expect(rank("Operations Manager - Petersburg", query), query).toBeUndefined();
    }
    for (const query of ["law", "lawyer"]) {
      expect(rank("Law Clerk", query), query).toBeDefined();
      expect(rank("Lawyer", query), query).toBeDefined();
      expect(rank("Counsel - Lawrence", query), query).toBeUndefined();
      expect(rank("Deputy - Lawton", query), query).toBeUndefined();
      expect(rank("Lawful Intercept Specialist", query), query).toBeUndefined();
    }
    for (const query of ["fire", "firefighter"]) {
      expect(rank("Fire Marshal", query), query).toBeDefined();
      expect(rank("Firefighter", query), query).toBeDefined();
      expect(rank("Firefly Technician", query), query).toBeUndefined();
      expect(rank("Firewall Engineer", query), query).toBeUndefined();
      expect(rank("Fireworks Specialist", query), query).toBeUndefined();
    }
    for (const query of ["web", "website"]) {
      expect(rank("Web Developer", query), query).toBeDefined();
      expect(rank("Website Manager", query), query).toBeDefined();
      expect(rank("Webex Support Agent", query), query).toBeUndefined();
      expect(rank("WebLogic Administrator", query), query).toBeUndefined();
      expect(rank("WebRTC Engineer", query), query).toBeUndefined();
    }
    for (const query of ["tax", "taxation"]) {
      expect(rank("Tax Analyst", query), query).toBeDefined();
      expect(rank("Taxation Specialist", query), query).toBeDefined();
      expect(rank("Taxonomy Analyst", query), query).toBeUndefined();
    }
    expect(rank("Car", "car")).toBe(0);
    expect(rank("Firefighter", "firefighter")).toBe(0);
  });

  // SEARCH-swe-prefix-match (D-600000000001): "swe" was read as the start of any word, so live
  // GET /api/jobs/results?q=swe listed 40 of 43 jobs naming Sweden or Swedish (Swedish Speaking, Sweden),
  // while JOB_TITLE_VOCABULARY and TECH_WORD_PLACE_ALIASES already treat "swe" as a software-engineer word.
  it("reads swe as software engineer roles, never Swedish or Sweden", () => {
    expect(rank("Software Engineer", "swe")).toBeDefined();
    expect(rank("Site Reliability Engineer - SWE", "swe")).toBeDefined();
    expect(rank("Technical Lead, SWE", "swe")).toBeDefined();
    expect(rank("Business Development Representative - Swedish Speaking", "swe")).toBeUndefined();
    expect(rank("Senior Regulatory Counsel, Sweden", "swe")).toBeUndefined();
    expect(rank("Freelance Learning Content Reviewer: Swedish for English Speakers", "swe")).toBeUndefined();
    expect(rank("Software Engineer", "swe engineer")).toBeDefined();
    expect(rank("Enterprise Solutions Engineer - Sweden", "swe engineer")).toBeUndefined();
    expect(rank("Lead - Solution Engineer(Dutch/Swedish speaking)", "swe engineer")).toBeUndefined();
  });

  it("keeps product design role titles first: Product Designer and Product Design Manager rank above unrelated titles", () => {
    expect(rank("Product Designer", "product design")).toBe(1);
    expect(rank("Product Design Manager", "product design")).toBe(1);
    expect(rank("Senior Product Designer", "product design")).toBe(2);
    expect(rank("Product Design", "product design")).toBe(0);
    expect(rank("Technical Program Manager, AI for Chip Design", "product design")).toBeUndefined();
    expect(rank("Senior Designated Support Engineer", "product design")).toBeUndefined();
  });
});

describe("shared/jobTitleTerms: the database pattern reads a title the way the ranking does (D-500 follow-up)", () => {
  /** MySQL's ICU class and JavaScript's agree on plain letters and digits, where every title below is written. */
  const asJavaScript = (pattern: string) => new RegExp(pattern.replaceAll("[:alnum:]", "a-zA-Z0-9"), "i");
  const titles = [
    "Frontend Engineer, Payments & Risk", "Front-End Developer", "Senior Front End Engineer", "Sr. PM, Payments", "PMO Analyst",
    "Manager, Sales Development - GCP", "Software Engineer II, Android", "Software Engineer 2", "QA/DevOps Engineer", "Dev Ops Lead",
    "Staff Software Engineer - AI, Developer Experience", "Maintenance Technician", "L2 Support Engineer", "Product Managers Guild",
    "Product Manager", "Threat Investigator Team Lead", "Senior HR Business Partner", "Engineering Manager", "Latest Offers Manager",
    "Full-Stack Software Engineer", "Fullstack Developer", "Backend Engineer, Link", "Developer Advocate", "DevOps Engineer",
    "Sales Development Representative", "Device Safety & Risk Operations Fraud Specialist - Toronto", "Product Designer",
    "Senior Designated Support Engineer",
  ];
  const queries = ["frontend developer", "front end", "pm", "sde 2", "ai", "hr", "ba", "qa engineer", "sr product manager", "dev ops", "2", "test", "full stack dev", "engineer", "dev", "design", "product design"];

  it("matches exactly the titles the ranking keeps, search by search", () => {
    for (const query of queries) {
      const plans = buildJobTitleTermPlans(query);
      for (const title of titles) {
        const stored = plans.some(plan => plan.every(group => group.alternatives.some(alternative => {
          const pattern = jobTitleTermPattern(alternative, "[:alnum:]");
          return pattern !== null && asJavaScript(pattern).test(title);
        })));
        expect([query, title, stored]).toEqual([query, title, rankJobTitleWithSynonyms(title, [], query) !== undefined]);
      }
    }
  });

  it("writes a term as its words in a row, bounded at the start and, for a short or multi-word term, at the end", () => {
    expect(jobTitleTermPattern("pm", "[:alnum:]")).toBe("(?<![[:alnum:]])pm(?![[:alnum:]])");
    expect(jobTitleTermPattern("2", "[:alnum:]")).toBe("(?<![[:alnum:]])2(?![[:alnum:]])");
    // dev is a synonym stem (issue #3397): it is the whole word, never the start of "Development".
    expect(jobTitleTermPattern("dev", "a-z0-9")).toBe("(?<![a-z0-9])d[eèéêë]v(?![a-z0-9])");
    // design is a synonym stem too: whole word only, never "Designated"; its longer synonym designer keeps the word-start form.
    expect(jobTitleTermPattern("design", "a-z0-9")).toBe("(?<![a-z0-9])d[eèéêë]s[iìíîï]g[nñ](?![a-z0-9])");
    expect(jobTitleTermPattern("designer", "a-z0-9")).toBe("(?<![a-z0-9])d[eèéêë]s[iìíîï]g[nñ][eèéêë]r");
    expect(jobTitleTermPattern("sde", "a-z0-9", true)).toBe("(?<![a-z0-9])sd[eèéêë](?![a-z0-9])");
    // A compound may be written solid, spaced or hyphenated, whichever way the alternative spells it.
    const compound = "(?<![a-z0-9])fr[oòóôõöø][nñ]t[^a-z0-9]*[eèéêë][nñ]d";
    for (const spelling of ["frontend", "front end", "front-end", "Front‑End"]) expect(jobTitleTermPattern(spelling, "a-z0-9")).toBe(compound);
    expect(jobTitleTermPattern("business analyst", "a-z0-9")).toBe("(?<![a-z0-9])b[uùúûü]s[iìíîï][nñ][eèéêë]ss[^a-z0-9]+[aàáâãäå][nñ][aàáâãäå]l[yýÿ]st(?![a-z0-9])");
    expect(jobTitleTermPattern(" -- ", "a-z0-9")).toBeNull();
  });

  it("finds an accented title for a search typed without accents", () => {
    const developer = new RegExp(jobTitleTermPattern("developpeur", "a-zA-Z0-9\\u00C0-\\u024F") ?? "(?!)", "i");
    expect(developer.test("Développeur Full Stack")).toBe(true);
    expect(developer.test("Senior Développeuse")).toBe(false);
    expect(new RegExp(jobTitleTermPattern("ingenieur", "a-zA-Z0-9\\u00C0-\\u024F") ?? "(?!)", "i").test("Ingénieur Logiciel")).toBe(true);
    expect(normalizeTitleText("Développeur Full Stack")).toBe("developpeur full stack");
    expect(rankJobTitleWithSynonyms("Développeur Full Stack", [], "developpeur")).toBe(1);
  });
});

describe("SEARCH-tech-skill-queries (D-775): technical skill terms stay distinct whole tokens", () => {
  const rank = (title: string, query: string, companyName?: string) => rankJobTitleWithSynonyms(title, [], query, companyName);

  it("builds one reviewed group per technical skill, before punctuation stripping", () => {
    expect(buildJobTitleTermGroups("C++ developer")).toEqual([["cplusplus"], expect.arrayContaining(["developer", "engineer", "dev"])]);
    expect(buildJobTitleTermGroups("C#")).toEqual([["csharp"]]);
    expect(buildJobTitleTermGroups(".NET")).toEqual([["dotnet"]]);
    expect(buildJobTitleTermGroups("Node.js")).toEqual([["nodejs"]]);
    expect(buildJobTitleTermGroups("Next.js")).toEqual([["nextjs"]]);
    expect(buildJobTitleTermGroups("React.js")).toEqual([["reactjs"]]);
    expect(buildJobTitleTermGroups("Vue.js")).toEqual([["vuejs"]]);
    expect(buildJobTitleTermPlans("nodejs").map(plan => plan.map(group => group.typed))).toEqual([[["nodejs"]]]);
  });

  it("matches C++ only as C++/CPP/cplusplus, never C#, C Suite, Creative or bare c", () => {
    expect(rank("C++ Developer", "C++")).toBe(1);
    expect(rank("Senior C++ Developer", "C++")).toBe(2);
    expect(rank("CPP Developer", "C++")).toBe(1);
    expect(rank("C++ Developer", "CPP")).toBe(1);
    expect(rank("CPP Developer", "cplusplus")).toBe(1);
    expect(rank("C# Developer", "C++")).toBeUndefined();
    expect(rank("Executive Assistant - C Suite", "C++")).toBeUndefined();
    expect(rank("Creative Director", "C++")).toBeUndefined();
    expect(rank("C Developer", "C++")).toBeUndefined();
  });

  it("matches C# only as C#/CSharp, never C++, C Suite or Creative", () => {
    expect(rank("C# Developer", "C#")).toBe(1);
    expect(rank("Senior C# Developer", "C#")).toBe(2);
    expect(rank("CSharp Developer", "C#")).toBe(1);
    expect(rank("C# Developer", "CSharp")).toBe(1);
    expect(rank("C++ Developer", "C#")).toBeUndefined();
    expect(rank("Executive Assistant - C Suite", "C#")).toBeUndefined();
    expect(rank("Creative Director", "C#")).toBeUndefined();
  });

  it("matches .NET only as .NET/DotNet/ASP.NET/ASPNet, never Network, Netflix or net*", () => {
    expect(rank(".NET Developer", ".NET")).toBe(1);
    expect(rank("Senior .NET Developer", ".NET")).toBe(2);
    expect(rank("DotNet Developer", ".NET")).toBe(1);
    expect(rank("ASP.NET Developer", ".NET")).toBe(1);
    expect(rank("ASPNet Core Developer", "ASP.NET")).toBe(1);
    expect(rank("DotNet Developer", "DotNet")).toBe(1);
    expect(rank("Senior Network Engineer - Wifi Architect", ".NET")).toBeUndefined();
    expect(rank("Senior Network Reliability Engineer - Cloud Networking", ".NET")).toBeUndefined();
    expect(rank("Netflix Engineer", ".NET")).toBeUndefined();
    expect(rank("Automation Engineer - Networking", ".NET developer")).toBeUndefined();
  });

  it("matches dotted JavaScript skills in every reviewed spelling, and nodejs matches Node.js", () => {
    expect(rank("Node.js Developer", "Node.js")).toBe(1);
    expect(rank("NodeJS Developer", "Node.js")).toBe(1);
    expect(rank("Node JS Developer", "Node.js")).toBe(1);
    expect(rank("Node.js Developer", "nodejs")).toBe(1);
    expect(rank("Node JS Developer", "nodejs")).toBe(1);
    expect(rank("NodeJS Developer", "Node JS")).toBe(1);
    expect(rank("Node Developer", "Node.js")).toBeUndefined();
    expect(rank("Next.js Developer", "Next.js")).toBe(1);
    expect(rank("NextJS Developer", "nextjs")).toBe(1);
    expect(rank("React.js Developer", "React.js")).toBe(1);
    expect(rank("ReactJS Developer", "React JS")).toBe(1);
    expect(rank("React Native Developer", "React.js")).toBeUndefined();
    expect(rank("Vue.js Developer", "Vue.js")).toBe(1);
    expect(rank("VueJS Developer", "Vue JS")).toBe(1);
  });

  it("keeps every term AND-ed for a skill plus a role word", () => {
    expect(rank("C++ Developer", "C++ developer")).toBe(0);
    expect(rank("C++ Engineer", "C++ developer")).toBe(3);
    expect(rank("C++ Designer", "C++ developer")).toBeUndefined();
    expect(rank("C# Developer", "C# developer")).toBe(0);
    expect(rank("C# Engineer", "C# developer")).toBe(3);
    expect(rank("C# Designer", "C# developer")).toBeUndefined();
    expect(rank(".NET Developer", ".NET developer")).toBe(0);
    expect(rank(".NET Engineer", ".NET developer")).toBe(3);
    expect(rank(".NET Designer", ".NET developer")).toBeUndefined();
    expect(rank("Node.js Developer", "Node.js developer")).toBe(0);
    expect(rank("NodeJS Engineer", "Node.js developer")).toBe(3);
    expect(rank("Node.js Designer", "Node.js developer")).toBeUndefined();
  });

  it("gives the database pattern the same whole-token reading as the ranking, search by search", () => {
    const asJavaScript = (pattern: string) => new RegExp(pattern.replaceAll("[:alnum:]", "a-zA-Z0-9"), "i");
    const titles = [
      "C++ Developer", "Senior C++ Developer", "CPP Engineer", "C# Developer", "CSharp Engineer",
      ".NET Developer", "Senior .NET Developer", "DotNet Engineer", "ASP.NET Developer", "ASPNet Core Developer",
      "Node.js Developer", "NodeJS Developer", "Node JS Developer", "Next.js Developer", "NextJS Developer",
      "React.js Developer", "ReactJS Developer", "Vue.js Developer", "VueJS Developer", "Node Developer",
      "Executive Assistant - C Suite", "Creative Director", "Senior Network Engineer - Wifi Architect",
      "Netflix Engineer", "C++ Designer", "C# Designer", ".NET Designer", "Node.js Designer",
    ];
    const queries = [
      "C++", "CPP", "cplusplus", "C#", "CSharp", ".NET", "DotNet", "ASP.NET", "Node.js", "nodejs", "Node JS",
      "Next.js", "React.js", "Vue.js", "C++ developer", "C# developer", ".NET developer", "Node.js developer",
    ];
    for (const query of queries) {
      const plans = buildJobTitleTermPlans(query);
      for (const title of titles) {
        const stored = plans.some(plan => plan.every(group => group.alternatives.some(alternative => {
          const pattern = jobTitleTermPattern(alternative, "[:alnum:]");
          return pattern !== null && asJavaScript(pattern).test(title);
        })));
        expect([query, title, stored]).toEqual([query, title, rank(title, query) !== undefined]);
      }
    }
  });

  it("writes a technical skill as a reviewed whole-token pattern, never a single letter or net*", () => {
    expect(jobTitleTermPattern("cplusplus", "a-z0-9")).toBe("(?<![a-z0-9])(?:c[+][+]|cpp|cplusplus)(?![a-z0-9])");
    expect(jobTitleTermPattern("csharp", "a-z0-9")).toBe("(?<![a-z0-9])(?:c[#]|csharp)(?![a-z0-9])");
    expect(jobTitleTermPattern("dotnet", "a-z0-9")).toBe("(?<![a-z0-9])(?:asp[.]net|[.]net|dotnet|aspnet)(?![a-z0-9])");
    expect(jobTitleTermPattern("nodejs", "a-z0-9")).toBe("(?<![a-z0-9])(?:node[^a-z0-9]*js)(?![a-z0-9])");
    expect(jobTitleTermPattern("nextjs", "[:alnum:]")).toBe("(?<![[:alnum:]])(?:next[^[:alnum:]]*js)(?![[:alnum:]])");
    expect(jobTitleTermPattern("reactjs", "a-z0-9")).toBe("(?<![a-z0-9])(?:react[^a-z0-9]*js)(?![a-z0-9])");
    expect(jobTitleTermPattern("vuejs", "a-z0-9")).toBe("(?<![a-z0-9])(?:vue[^a-z0-9]*js)(?![a-z0-9])");
  });

  it("keeps short words, synonyms and company-name matching unchanged", () => {
    expect(rank("C Developer", "c")).toBe(1);
    expect(rank("Senior Product Manager", "sr pm")).toBe(3);
    expect(rank("Frontend Engineer, Link", "stripe frontend engineer", "Stripe")).toBe(3);
    expect(rank("Complaints Analyst III", "coin analyst", "Coinbase")).toBeUndefined();
  });
});

describe("SEARCH-role-at-company (D-790): the connector at between a role and a company", () => {
  const rank = (title: string, query: string, companyName?: string) => rankJobTitleWithSynonyms(title, [], query, companyName);

  it("treats a standalone at between a role word and a company as a separator", () => {
    expect(stripRoleAtConnector("engineer at stripe")).toBe("engineer stripe");
    expect(stripRoleAtConnector("designer at stripe")).toBe("designer stripe");
    expect(stripRoleAtConnector("software engineer at google")).toBe("software engineer google");
    expect(stripRoleAtConnector("Engineer at Stripe")).toBe("Engineer Stripe");
    expect(buildJobTitleTermPlans("engineer at stripe").map(plan => plan.map(group => group.typed))).toEqual([[["engineer"], ["stripe"]]]);
    expect(buildJobTitleTermGroups("designer at stripe").map(group => group[0])).toEqual(["designer", "stripe"]);
  });

  it("ranks the company's role jobs the same as the query without at", () => {
    expect(rank("Senior Engineer, Payments", "engineer at stripe", "Stripe")).toBe(3);
    expect(rank("Product Designer", "designer at stripe", "Stripe")).toBe(3);
    expect(rank("Software Engineer", "software engineer at google", "Google")).toBe(3);
    expect(rank("Senior Engineer, Payments", "engineer at stripe", "Stripe")).toBe(rank("Senior Engineer, Payments", "engineer stripe", "Stripe"));
  });

  it("keeps the whole-query phrase first when a title literally contains at", () => {
    expect(rank("Engineer at Stripe", "engineer at stripe")).toBe(0);
    expect(rank("Senior Engineer at Stripe", "engineer at stripe")).toBe(2);
    expect(rank("Engineer at Stripe", "engineer at stripe")).toBeLessThan(rank("Senior Engineer, Payments", "engineer at stripe", "Stripe")!);
  });

  it("never strips at when it is part of a company's own name or no role word is present", () => {
    expect(stripRoleAtConnector("AT&T engineer")).toBe("AT&T engineer");
    expect(stripRoleAtConnector("engineer AT&T")).toBe("engineer AT&T");
    expect(stripRoleAtConnector("jobs at stripe")).toBe("jobs at stripe");
    expect(stripRoleAtConnector("careers at stripe")).toBe("careers at stripe");
    expect(stripRoleAtConnector("at stripe")).toBe("at stripe");
    expect(stripRoleAtConnector("engineer at")).toBe("engineer at");
    expect(stripRoleAtConnector("engineer stripe")).toBe("engineer stripe");
    expect(stripRoleAtConnector("engineer in bengaluru")).toBe("engineer in bengaluru");
    expect(stripRoleAtConnector("remote data analyst")).toBe("remote data analyst");
    expect(stripRoleAtConnector("engineer jobs")).toBe("engineer jobs");
  });
});

describe("JOBS-short-role-word-substring (D-961): short role words read as whole words with the reviewed synonyms", () => {
  const rank = (title: string, query: string) => rankJobTitleWithSynonyms(title, [], query);
  const patternFor = (query: string) => new RegExp((jobTitleTermPattern(query, "[:alnum:]") ?? "(?!)").replaceAll("[:alnum:]", "a-zA-Z0-9"), "i");

  it.each([
    ["hr", "Senior HR Business Partner", "Three Sixty Lead"],
    ["it", "IT Helpdesk Specialist II", "Digital Marketing Manager"],
    ["ai", "AI Support Engineer, Ads", "Maintenance Technician"],
    ["ui", "UI/UX Designer | Banking", "Building Maintenance Engineer"],
    ["ux", "UX Design Intern", "Luxury Sales Associate"],
    ["qa", "QA Automation Engineer, Oracle ERP", "Qatar Airways Analyst"],
    ["ml", "ML Engineer", "HTML Email Developer"],
    ["pm", "PM- Channels", "Expansion & Market Development Manager"],
    ["bi", "BI Analyst", "Ability Support Coordinator"],
    ["pr", "PR Lead, EMEA", "Program Manager"],
  ] as const)("%s matches %j as a whole word, never %j", (query, roleTitle, otherTitle) => {
    expect(rank(roleTitle, query), roleTitle).toBeDefined();
    expect(rank(otherTitle, query), otherTitle).toBeUndefined();
    expect(patternFor(query).test(roleTitle), roleTitle).toBe(true);
    expect(patternFor(query).test(otherTitle), otherTitle).toBe(false);
  });

  it("reads it as information technology, the stopword the full-text index drops", () => {
    expect(buildJobTitleTermGroups("it")[0]).toEqual(expect.arrayContaining(["it", "information technology"]));
    expect(rank("Information Technology Specialist", "it")).toBeDefined();
    expect(rank("IT Helpdesk Specialist II", "it")).toBeDefined();
    expect(rank("Digital Marketing Manager", "it")).toBeUndefined();
  });
});

describe("SEARCH-for-connector-query (D-964): the connector for between a role and a company", () => {
  const rank = (title: string, query: string, companyName?: string) => rankJobTitleWithSynonyms(title, [], query, companyName);

  it("drops a leading connector for from the title reading", () => {
    expect(stripRoleAtConnector("for software engineer")).toBe("software engineer");
    expect(stripRoleAtConnector("for engineer")).toBe("engineer");
    expect(stripRoleAtConnector("for stripe")).toBe("stripe");
  });

  it("treats a standalone for between a role word and a company as a separator", () => {
    expect(stripRoleAtConnector("engineer for stripe")).toBe("engineer stripe");
    expect(stripRoleAtConnector("designer for stripe")).toBe("designer stripe");
    expect(stripRoleAtConnector("software engineer for stripe")).toBe("software engineer stripe");
    expect(stripRoleAtConnector("Engineer for Stripe")).toBe("Engineer Stripe");
    expect(stripRoleAtConnector("for software engineer at stripe")).toBe("software engineer stripe");
    expect(buildJobTitleTermPlans("engineer for stripe").map(plan => plan.map(group => group.typed))).toEqual([[["engineer"], ["stripe"]]]);
    expect(buildJobTitleTermGroups("designer for stripe").map(group => group[0])).toEqual(["designer", "stripe"]);
  });

  it("ranks the company's role jobs the same as the query without for", () => {
    expect(rank("Senior Engineer, Payments", "engineer for stripe", "Stripe")).toBe(3);
    expect(rank("Product Designer", "designer for stripe", "Stripe")).toBe(3);
    expect(rank("Software Engineer", "software engineer for stripe", "Stripe")).toBe(3);
    expect(rank("Software Engineer", "for software engineer")).toBe(0);
    expect(rank("Senior Engineer, Payments", "engineer for stripe", "Stripe")).toBe(rank("Senior Engineer, Payments", "engineer stripe", "Stripe"));
  });

  it("keeps the whole-query phrase first when a title literally contains for", () => {
    expect(rank("Engineer for Stripe", "engineer for stripe")).toBe(0);
    expect(rank("Senior Engineer for Stripe", "engineer for stripe")).toBe(2);
    expect(rank("Engineer for Stripe", "engineer for stripe")).toBeLessThan(rank("Senior Engineer, Payments", "engineer for stripe", "Stripe")!);
  });

  it("never strips for when it is part of a word, the company name, or there is no role word", () => {
    expect(stripRoleAtConnector("Forbes engineer")).toBe("Forbes engineer");
    expect(stripRoleAtConnector("engineer for Forbes")).toBe("engineer Forbes");
    expect(stripRoleAtConnector("foreman engineer")).toBe("foreman engineer");
    expect(stripRoleAtConnector("for")).toBe("for");
    expect(stripRoleAtConnector("jobs for software engineer")).toBe("jobs for software engineer");
    expect(stripRoleAtConnector("stripe for engineer")).toBe("stripe for engineer");
    expect(stripRoleAtConnector("engineer for")).toBe("engineer for");
    expect(stripRoleAtConnector("engineer stripe")).toBe("engineer stripe");
    expect(stripRoleAtConnector("engineer in bengaluru")).toBe("engineer in bengaluru");
    expect(stripRoleAtConnector("engineer jobs")).toBe("engineer jobs");
  });
});

describe("SEARCH-role-typos: misspelled role words (D-498 budget)", () => {
  it.each([
    ["sofware engineer", "software engineer"],
    ["software enginer", "software engineer"],
    ["enginer", "engineer"],
    ["product manger", "product manager"],
    ["develper", "developer"],
    ["recruter", "recruiter"],
  ])("corrects %j to %j", (typed, corrected) => {
    expect(correctedRoleTypoQuery(typed)).toBe(corrected);
  });

  it("keeps valid role words, short tokens, ambiguous typos and company or place words unchanged", () => {
    for (const query of [
      "software engineer", "engineer", "product manager", "developer", "recruiter",
      "pm", "qa", "hr", "dev", "sre", "sales", "data",
      "stripe engineer", "london engineer", "bengaluru developer", "xyzzy engineer", "recru",
    ]) {
      expect(correctedRoleTypoQuery(query)).toBeNull();
    }
  });

  it("never invents a role outside the reviewed vocabulary", () => {
    expect(correctedRoleTypoQuery("wizard")).toBeNull();
    expect(correctedRoleTypoQuery("ninja")).toBeNull();
    expect(correctedRoleTypoQuery("rockstar")).toBeNull();
  });

  it("preserves the other words and their order", () => {
    expect(correctedRoleTypoQuery("senior sofware enginer remote")).toBe("senior software engineer remote");
    expect(correctedRoleTypoQuery("sofware engineer at stripe")).toBe("software engineer at stripe");
  });
});

describe("SEARCH-manger-typo: project is a reviewed role word, not a typo of product", () => {
  it("README: correctedRoleWord('project') is null and project managr corrects to project manager", () => {
    expect(correctedRoleWord("project")).toBeNull();
    expect(correctedRoleTypoQuery("project managr")).toBe("project manager");
    expect(correctedRoleTypoQuery("project manger")).toBe("project manager");
    expect(correctedRoleTypoQuery("project manager")).toBeNull();
    expect(correctedRoleTypoQuery("project")).toBeNull();
  });
});
