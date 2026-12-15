/**
 * JSON-LD on each page: does it parse, do the types search engines read (Article, Product, FAQPage,
 * Organization, BreadcrumbList, SoftwareApplication) carry their required and recommended
 * properties, and do the home page and posts have the markup that suits them.
 */
import { finding, isIndexable, plural } from "./check.mjs";
import { schemaFix } from "./fixes.mjs";
import { unresolved } from "./page.mjs";

export const CHECKS = {
  "schema.parse-error": "Every JSON-LD block parses",
  "schema.required": "JSON-LD types carry their required properties",
  "schema.recommended": "JSON-LD types carry their recommended properties",
  "schema.home.missing-org": "The home page has Organization (or WebSite) markup",
  "schema.post.missing-article": "Posts have Article markup",
};

/** The value the static reader leaves where the source decides at run time; see `static.mjs`. */
const RUNTIME = "{set at run time}";
const OPEN_KEY = "{more at run time}";

const ARTICLE = { required: ["headline"], recommended: ["datePublished", "author", "image", "dateModified"] };
const BUSINESS = { required: ["name", "address"], recommended: ["telephone", "url", "openingHoursSpecification"] };

/**
 * What each type needs. `required` follows schema.org's sense plus what Google's rich results
 * refuse without; `recommended` is what they use when present. `anyOf` is "at least one of".
 * Ratings and reviews are never asked for: a site either has real ones or must not mark any up.
 */
export const SCHEMA_RULES = {
  Article: ARTICLE,
  BlogPosting: ARTICLE,
  NewsArticle: ARTICLE,
  TechArticle: ARTICLE,
  Product: { required: ["name"], anyOf: [["offers", "review", "aggregateRating"]], recommended: ["image", "description", "brand"] },
  FAQPage: { required: ["mainEntity"], recommended: [] },
  Organization: { required: ["name", "url"], recommended: ["logo", "sameAs"] },
  Corporation: { required: ["name", "url"], recommended: ["logo", "sameAs"] },
  LocalBusiness: BUSINESS,
  BreadcrumbList: { required: ["itemListElement"], recommended: [] },
  SoftwareApplication: { required: ["name", "offers"], recommended: ["applicationCategory", "operatingSystem"] },
  WebApplication: { required: ["name", "offers"], recommended: ["applicationCategory", "operatingSystem"] },
  WebSite: { required: ["name", "url"], recommended: [] },
  HowTo: { required: ["name", "step"], recommended: [] },
  VideoObject: { required: ["name", "thumbnailUrl", "uploadDate"], recommended: ["description", "contentUrl"] },
  Event: { required: ["name", "startDate", "location"], recommended: ["endDate", "offers"] },
  JobPosting: { required: ["title", "description", "datePosted", "hiringOrganization"], recommended: ["jobLocation", "employmentType"] },
  Recipe: { required: ["name", "image"], recommended: ["recipeIngredient", "recipeInstructions"] },
  Person: { required: ["name"], recommended: [] },
};

const ARTICLE_TYPES = new Set(["Article", "BlogPosting", "NewsArticle", "TechArticle", "ScholarlyArticle", "Report", "LiveBlogPosting"]);
const ORG_TYPES = new Set(["Organization", "Corporation", "LocalBusiness", "WebSite", "OnlineBusiness", "OnlineStore", "NGO", "EducationalOrganization", "Store", "Restaurant", "MedicalBusiness", "ProfessionalService"]);

const typesOf = (node) => (Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]]).filter((t) => typeof t === "string").map((t) => t.replace(/^(https?:\/\/schema\.org\/|schema:)/, ""));

/** Every typed node in a JSON-LD block: top level, `@graph` members and arrays. */
export function schemaNodes(data) {
  const out = [];
  const visit = (v, depth) => {
    if (Array.isArray(v)) v.forEach((x) => visit(x, depth));
    else if (v && typeof v === "object") {
      if ("@type" in v) out.push(v);
      if (Array.isArray(v["@graph"])) visit(v["@graph"], depth + 1);
    }
  };
  visit(data, 0);
  return out;
}

/** The types a page's JSON-LD declares. */
export const schemaTypes = (page) => [...new Set(page.jsonld.flatMap((b) => schemaNodes(b.data).flatMap(typesOf)))];

const filled = (v) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);
const has = (node, key) => OPEN_KEY in node || filled(node[key]);
const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** What a node lacks beyond its plain property list: the inside of FAQ and breadcrumb entries, a price on an offer. */
function deeper(type, node) {
  const missing = [];
  if (type === "FAQPage") {
    const questions = list(node.mainEntity).filter((q) => q && typeof q === "object");
    const bad = questions.filter((q) => !(OPEN_KEY in q) && (!filled(q.name) || !(q.acceptedAnswer && typeof q.acceptedAnswer === "object" ? OPEN_KEY in q.acceptedAnswer || filled(q.acceptedAnswer.text) : q.acceptedAnswer === RUNTIME)));
    if (bad.length) missing.push(`\`name\` and \`acceptedAnswer.text\` on ${plural(bad.length, "question")}`);
  }
  if (type === "BreadcrumbList") {
    const items = list(node.itemListElement).filter((x) => x && typeof x === "object");
    const bad = items.filter((it, i) => !(OPEN_KEY in it) && (!filled(it.position) || !(filled(it.name) || (it.item && typeof it.item === "object" && filled(it.item.name))) || (i < items.length - 1 && !filled(it.item))));
    if (bad.length) missing.push(`\`position\`, \`name\` and \`item\` on ${plural(bad.length, "breadcrumb")}`);
  }
  if ((type === "SoftwareApplication" || type === "WebApplication" || type === "Product") && filled(node.offers)) {
    const offers = list(node.offers).filter((o) => o && typeof o === "object");
    const bad = offers.filter((o) => !(OPEN_KEY in o) && !filled(o.price) && !filled(o.priceSpecification) && !filled(o.lowPrice) && !filled(o.offers));
    if (bad.length) missing.push("`offers.price`");
  }
  return missing;
}

/**
 * @param {import("./page.mjs").Page[]} pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
export function schemaChecks(pages, site) {
  const out = [];
  for (const page of pages) {
    if (!isIndexable(page, site)) continue;
    for (const block of page.jsonld) {
      const at = { page, file: block.file ?? page.file, line: block.line };
      if (block.error) {
        out.push(finding("schema.parse-error", "fail", `A JSON-LD block is not valid JSON (${block.error}), so no engine reads it.`, `Build the object in code and print it with \`JSON.stringify\` in ${at.file ?? "the page's source"}; do not write the JSON by hand.`, at));
        continue;
      }
      for (const node of schemaNodes(block.data)) {
        for (const type of typesOf(node)) {
          const rule = SCHEMA_RULES[type];
          if (!rule) continue;
          const missing = [...rule.required.filter((k) => !has(node, k)).map((k) => `\`${k}\``), ...(rule.anyOf ?? []).filter((keys) => !keys.some((k) => has(node, k))).map((keys) => `one of ${keys.map((k) => `\`${k}\``).join(", ")}`), ...deeper(type, node)];
          if (missing.length) out.push(finding("schema.required", "fail", `${type} markup lacks ${missing.join(", ")}; without ${missing.length === 1 ? "it" : "them"} the markup is not eligible for rich results.`, `Add ${missing.join(", ")} to the ${type} object in ${at.file ?? "the page's source"}.`, { ...at, target: type }));
          const nice = rule.recommended.filter((k) => !has(node, k));
          if (nice.length) out.push(finding("schema.recommended", "warn", `${type} markup has no ${nice.map((k) => `\`${k}\``).join(", ")}.`, `Add ${nice.map((k) => `\`${k}\``).join(", ")} to the ${type} object in ${at.file ?? "the page's source"}, where the page has that information.`, { ...at, target: type }));
        }
      }
    }
    if (unresolved(page, "jsonld")) continue;
    const types = schemaTypes(page);
    if (page.route === "/" && !types.some((t) => ORG_TYPES.has(t))) out.push(finding("schema.home.missing-org", "warn", `The home page has ${types.length ? `${types.join(", ")} markup but no` : "no"} Organization or WebSite markup, which is where engines read the brand's name, logo and profiles.`, schemaFix("Organization", page, site), { page }));
    if (page.kind === "post" && !page.jsonld.some((b) => b.error) && !types.some((t) => ARTICLE_TYPES.has(t))) out.push(finding("schema.post.missing-article", "warn", `The post has ${types.length ? `${types.join(", ")} markup but no` : "no"} Article markup, so its author and dates are not machine-readable.`, schemaFix("Article", page, site), { page }));
  }
  return out;
}
