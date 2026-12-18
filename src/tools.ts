import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { isNew, lowestNewPrice, lowestSecondhandPrice, matchProducts, mentionsQuery, mergedProduct, mergeHits, mergeOffers, parseKey, SOURCE_IDS, verdict } from "./merge.js";
import { prisjakt } from "./sources/prisjakt.js";
import { pickForName } from "./pick.js";
import { LANGUAGE_ERROR, NON_LATIN_LETTER, normalizeTyreSizes, stripIntentWords } from "./query.js";
import type { CompareResult, MatchKind, MergedOffer, ProductDetail, ProductHit, SearchOptions, SearchResult, Source, SourceFailure, SourceId } from "./types.js";
import { WIDGET_TOOL_META } from "./widget/index.js";

export const INSTRUCTIONS = `Finds a product cheaper by checking Prisjakt.no, the Norwegian variant of the Swedish price comparison site. Flow: search → compare with a product's key for every store's price; compare also takes a Prisjakt product URL or a plain product name directly (a name must carry the product's model numbers, else compare reports not found rather than guess). Prices are NOK (Norwegian Krone) incl. VAT; shipping only where the site reports it. Prisjakt adds price history. Links go via the comparison site. Read-only.
search returns products from Prisjakt.no. sources shows the site's lowest new price, lowest used/refurbished price and offer count, cheapest the lower new price. Used and refurbished prices never count as a lowest or cheapest price. Variants such as 128 vs 256 GB or Pro vs non-Pro stay separate products.
compare returns new offers only unless include_used (cheapest_secondhand is reported regardless), sold-out offers last; each row's price, shipping, total and url belong to one offer. cheapest and cheapest_secondhand skip sold-out offers (their prices are often stale) unless nothing else is listed, cheapest_in_stock is reported in stock. Also includes price history and a verdict comparing the current price with it. Errors lists failures.
Query rules for search (and plain names given to compare): Swedish or English only, category words from other languages translated into Swedish (robot-pylesos → robotdammsugare, stiralna machine → tvättmaskin); brand + model + the spec that matters (128gb, 55 tum, 205/55 r16), colours in Swedish; no intent words (billigast, cheapest, köpa, pris, besta, deal, rea, begagnad, ny); price limits in min_price/max_price, never in the query; one product or category per query.
Always give the user each offer's url. Keep at most 3 calls in parallel.`;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const SOURCES: Record<SourceId, Source> = { prisjakt };

function failure(error: unknown) {
  return {
    content: [{ type: "text" as const, text: `Error: ${error instanceof Error ? error.message : String(error)}` }],
    isError: true,
  };
}

function result(run: () => Promise<object>) {
  return run().then(
    (data) => ({
      content: [{ type: "text" as const, text: JSON.stringify(data) }],
      structuredContent: data as Record<string, unknown>,
    }),
    failure,
  );
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const EMPTY_HINT =
  "Nothing found. Search again with Swedish product words (robotdammsugare, tvättmaskin, hörlurar), brand + model (roborock s8, bosch serie 6) or fewer words; put price limits in min_price/max_price, not in the query.";



/**
 * Each site gets the query (tyre sizes spaced as the sites write them) and keeps the hits that mention it.
 * A site with no such hit is asked once more without intent words and price phrases ("cheapest", "pris",
 * "under 1000"): Prisjakt finds nothing unless every word is in a product.
 */
async function search(input: string, opts: SearchOptions, sources: readonly SourceId[]): Promise<SearchResult> {
  if (opts.min_price !== undefined && opts.max_price !== undefined && opts.min_price > opts.max_price) {
    throw new Error("min_price is above max_price.");
  }
  if (NON_LATIN_LETTER.test(input)) throw new Error(LANGUAGE_ERROR);
  const query = normalizeTyreSizes(input);
  const reduced = stripIntentWords(query);
  let reducedFound = false;
  const find = async (source: SourceId) => {
    const fitting = async (text: string) => (await SOURCES[source].search(text, opts)).filter((hit) => mentionsQuery(text, hit.name, hit.category));
    const hits = await fitting(query);
    if (hits.length || !reduced) return hits;
    const retried = await fitting(reduced);
    if (retried.length) reducedFound = true;
    return retried;
  };
  const settled = await Promise.allSettled(sources.map(find));
  const lists: Partial<Record<SourceId, ProductHit[]>> = {};
  const errors: SourceFailure[] = [];
  settled.forEach((outcome, i) => {
    if (outcome.status === "fulfilled") lists[sources[i]] = outcome.value;
    else errors.push({ source: sources[i], message: message(outcome.reason) });
  });
  if (errors.length === sources.length) throw new Error(errors.map((e) => `${SOURCES[e.source].label}: ${e.message}`).join("; "));
  const used = reducedFound ? reduced : query;
  let products = mergeHits(lists, { query: used ?? query });
  const found: SearchResult = { query: input, products: products.slice(0, opts.limit), errors };
  if (used && used !== input) found.used_query = used;
  if (found.products.length === 0 && errors.length === 0) found.hint = EMPTY_HINT;
  return found;
}

interface CompareArgs {
  product: string;
  in_stock_only: boolean;
  include_used: boolean;
  limit: number;
}

/** Site ids for a compare argument: a key, a product page URL or a product name (searched, then pickForName). */
async function resolve(product: string, errors: SourceFailure[]): Promise<{ ids: Partial<Record<SourceId, string>>; match: MatchKind }> {
  const ids = parseKey(product);
  if (ids) return { ids, match: null };
  const text = product.trim();
  if (/^https?:\/\//i.test(text) || /prisjakt\.no\//i.test(text)) {
    const url = /^https?:\/\//i.test(text) ? text : `https://${text}`;
    for (const source of SOURCE_IDS) {
      const id = SOURCES[source].parseUrl(url);
      if (id) return { ids: { [source]: id }, match: null };
    }
    throw new Error(`Not a Prisjakt.no product page URL: ${text}. Use a link to one product (prisjakt.no/produkt.php?p=…), a key from search, or the product's name.`);
  }
  // Five rows hold the plain model in every fixture query checked (at most row 3).
  const found = await search(text, { limit: 5 }, SOURCE_IDS);
  errors.push(...found.errors);
  // search keeps only listings carrying every model code and number of the name (mentionsQuery), so a
  // name like "samsung qe55q80d" finds that TV or nothing, never some other Samsung; pickForName then
  // prefers the plain model the name states over a variant ranked above it.
  const picked = pickForName(text, found.products);
  if (!picked) {
    throw new Error(`Nothing on Prisjakt.no matches "${text}" with all its model numbers. Check the model code, try fewer or different words, or search first.`);
  }
  return { ids: parseKey(picked.key) ?? {}, match: picked.match };
}

async function fetchDetails(ids: Partial<Record<SourceId, string>>, errors: SourceFailure[]): Promise<Partial<Record<SourceId, ProductDetail>>> {
  const wanted = SOURCE_IDS.filter((source) => ids[source]);
  const settled = await Promise.allSettled(wanted.map((source) => SOURCES[source].product(ids[source] as string)));
  const details: Partial<Record<SourceId, ProductDetail>> = {};
  settled.forEach((outcome, i) => {
    if (outcome.status === "fulfilled") details[wanted[i]] = outcome.value;
    else errors.push({ source: wanted[i], message: message(outcome.reason) });
  });
  return details;
}


async function compare(args: CompareArgs): Promise<CompareResult> {
  const errors: SourceFailure[] = [];
  const { ids, match: resolved } = await resolve(args.product, errors);
  const details = await fetchDetails(ids, errors);
  const found = SOURCE_IDS.filter((source) => details[source]);
  if (found.length === 0) throw new Error(errors.map((e) => `${SOURCES[e.source].label}: ${e.message}`).join("; "));

  let match = resolved;
  const listed = SOURCE_IDS.map((source) => details[source]).filter((detail): detail is ProductDetail => detail !== undefined);
  const product = mergedProduct(listed, match);
  // A site's listing price can be a used or refurbished one when it has no new offers; the offers tell them apart.
  for (const detail of listed) {
    const listing = product.sources[detail.source];
    if (!listing) continue;
    listing.lowest_price = lowestNewPrice(detail.offers);
    listing.lowest_price_secondhand = lowestSecondhandPrice(detail.offers);
  }

  const all = mergeOffers(listed.flatMap((detail) => detail.offers));
  const fresh = all.filter(isNew);
  // mergeOffers puts sold-out rows last, so the first new / used row is the cheapest one not known to
  // be sold out, falling back to a sold-out one only when nothing else is listed.
  const cheapest = fresh[0] ?? null;
  const cheapest_in_stock = fresh.find((offer) => offer.in_stock === true) ?? null;
  const cheapest_secondhand = all.find((offer) => !isNew(offer)) ?? null;
  const siteOf = (offer: MergedOffer) =>
    (Object.entries(offer.seen_on) as [SourceId, number][]).find(([, price]) => price === offer.price)?.[0] ?? (Object.keys(offer.seen_on)[0] as SourceId);
  product.cheapest = cheapest ? { price: cheapest.price, source: siteOf(cheapest) } : null;

  const offers: MergedOffer[] = all
    .filter((offer) => args.include_used || isNew(offer))
    .filter((offer) => !args.in_stock_only || offer.in_stock === true)
    .slice(0, args.limit);
  const history = details.prisjakt?.history ?? null;
  const site = history ? SOURCES[history.source].label : "";
  return {
    product,
    offers,
    cheapest,
    cheapest_in_stock,
    cheapest_secondhand,
    history,
    verdict: verdict(history ? (product.sources[history.source]?.lowest_price ?? null) : null, history, site),
    errors,
  };
}

export function registerTools(server: McpServer) {
  server.registerTool(
    "search",
    {
      title: "Search on Prisjakt.no",
      description:
        "Use this when the user wants to know what a product costs in Swedish shops (Elgiganten, Power, NetOnNet, Webhallen, Inet, Komplett, CDON and others, via Prisjakt.no). Not for second-hand classified ads (Blocket, Tradera) or prices outside Sweden. Returns products from Prisjakt.no: key (pass to compare), name, brand, category, image, rating, per site the lowest new and used/refurbished price, offer count and url (sources), match (gtin, name; null for one site) and cheapest (lowest new price; used never counts). used_query shows the words searched when they differ from query; hint says what to try when nothing is found; errors lists a site that failed while the other answered.",
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe(
            "Product or category in Swedish or English, e.g. 'robotdammsugare roborock', 'tvättmaskin bosch', 'iphone 16 128gb', 'dubbdäck 205/55 r16'. Translate category words from other languages into Swedish (наушники → hörlurar). Brand + model + the spec that matters (128gb, 55 tum, 205/55 r16); colours in Swedish (svart, vit). No intent words: billig/billigast/cheapest, köpa/buy, pris/price, bästa/best, deal/rea, begagnad/used, ny/new. Price limits go in min_price/max_price, not here. One product or category per query.",
          ),
        min_price: z.number().min(0).optional().describe("Lowest price, NOK (Norwegian Krone) incl. VAT, e.g. 500 for 'över 500 kr'."),
        max_price: z.number().min(0).optional().describe("Highest price, NOK (Norwegian Krone) incl. VAT, e.g. 1000 for 'under 1000 kr'."),
        limit: z.number().int().min(1).max(20).default(8).describe("Products to return, 1-20, default 8."),
        sources: z
          .array(z.enum(["prisjakt"]))
          .min(1)
          .optional()
          .describe("Site to search (only Prisjakt available)."),
      },
      annotations: { title: "Search on Prisjakt.no", ...READ_ONLY },
      _meta: WIDGET_TOOL_META,
    },
    ({ query, min_price, max_price, limit, sources }) =>
      result(() => search(query, { limit, min_price, max_price }, sources ? SOURCE_IDS.filter((s) => sources.includes(s)) : SOURCE_IDS)),
  );

  server.registerTool(
    "compare",
    {
      title: "Compare store prices",
      description:
        "Use this when the user wants every store's price for one product, whether a price is good or a deal right now (Black Friday, rea), or its price history and lowest price in the last 30/90 days. Not for finding products: search first unless the name carries model numbers. Offers from Prisjakt.no, cheapest first by total (price + shipping) when shipping is known, sold-out last. Also cheapest (new), cheapest_secondhand and cheapest_in_stock, skipping sold-out offers unless nothing else is listed; price history (lowest new price per day, 30/90-day and all-time lows) and a verdict on the current price against it.",
      inputSchema: {
        product: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe(
            "A key from search ('prisjakt:123'), a Prisjakt.no product page URL, or a plain product name with its model numbers, e.g. 'airpods pro 3', 'samsung qe55q80d'. Names follow search's query rules: Swedish or English, brand and model in Latin letters, no intent words (billigast, pris, köpa). The top search result carrying the model numbers is used, preferring one without variant words the name lacks (Ultra, Pro, Max) and the regional model code most stores sell; none = not found.",
          ),
        in_stock_only: z.boolean().default(false).describe("List only offers the site reports in stock. Default false."),
        include_used: z
          .boolean()
          .default(false)
          .describe("Also list used and refurbished offers. Default false: new only (unknown condition counts as new). cheapest_secondhand is reported either way."),
        limit: z.number().int().min(1).max(50).default(20).describe("Offers to list, 1-50, default 20."),
      },
      annotations: { title: "Compare store prices", ...READ_ONLY },
      _meta: WIDGET_TOOL_META,
    },
    (args) => result(() => compare(args)),
  );
}
