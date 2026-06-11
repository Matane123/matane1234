const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = path.join(__dirname, "public");
const DEFAULT_URL =
  "https://www.bfmtv.com/economie/replay-emissions/objectif-croissance/page12/";
const KASPR_API_KEY = process.env.KASPR_API_KEY || "";
const KASPR_API_URL = process.env.KASPR_API_URL || "";
const LEMLIST_API_KEY = process.env.LEMLIST_API_KEY || "";
const LEMLIST_API_BASE = "https://api.lemlist.com/api";
const SEARCH_RESULT_LIMIT = 5;

const BLOCKED_RESULT_HOSTS = [
  "bfmtv.com",
  "facebook.com",
  "linkedin.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "pagesjaunes.fr",
  "societe.com",
  "pappers.fr",
  "verif.com",
];

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
  };

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Fichier introuvable");
      return;
    }

    res.writeHead(200, {
      "content-type": contentTypes[ext] || "application/octet-stream",
    });
    res.end(data);
  });
}

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&eacute;/gi, "é")
    .replace(/&egrave;/gi, "è")
    .replace(/&ecirc;/gi, "ê")
    .replace(/&agrave;/gi, "à")
    .replace(/&ccedil;/gi, "ç")
    .replace(/&ocirc;/gi, "ô")
    .replace(/&ucirc;/gi, "û")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCharCode(Number.parseInt(code, 16))
    );
}

function decodeEntitiesDeep(value) {
  let current = value;
  for (let index = 0; index < 5; index += 1) {
    const next = decodeEntities(current);
    if (next === current) {
      break;
    }
    current = next;
  }
  return current;
}

function cleanText(html) {
  const decoded = decodeEntitiesDeep(html);
  return decoded
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function isBlockedResult(rawUrl) {
  const hostname = getHostname(rawUrl);
  return BLOCKED_RESULT_HOSTS.some(
    (blockedHost) => hostname === blockedHost || hostname.endsWith(`.${blockedHost}`)
  );
}

function extractSearchResultUrls(html) {
  const urls = [];
  const seen = new Set();
  const linkRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi;
  let match;

  while ((match = linkRegex.exec(html))) {
    let href = decodeEntitiesDeep(match[1]);

    try {
      if (href.startsWith("//")) {
        href = `https:${href}`;
      }

      const parsed = new URL(href);
      if (parsed.hostname.includes("duckduckgo.com") && parsed.searchParams.get("uddg")) {
        href = parsed.searchParams.get("uddg");
      }

      const normalized = new URL(href).toString();
      if (
        !seen.has(normalized) &&
        /^https?:\/\//i.test(normalized) &&
        !isBlockedResult(normalized)
      ) {
        seen.add(normalized);
        urls.push(normalized);
      }
    } catch {
      // Ignore search links that are not absolute result URLs.
    }
  }

  return urls.slice(0, SEARCH_RESULT_LIMIT);
}

function extractPublicPhones(text) {
  const phones = new Set();
  const normalized = decodeEntitiesDeep(text);
  const phoneRegex =
    /(?:\+33|0033|0)\s*[1-59](?:[\s().-]*\d{2}){4}/g;
  const matches = normalized.match(phoneRegex) || [];

  for (const match of matches) {
    const digits = match.replace(/\D/g, "");
    const national =
      digits.startsWith("0033") || digits.startsWith("33")
        ? `0${digits.slice(digits.startsWith("0033") ? 4 : 2)}`
        : digits;

    if (/^0[1-59]\d{8}$/.test(national)) {
      phones.add(national.replace(/(\d{2})(?=\d)/g, "$1 ").trim());
    }
  }

  return [...phones];
}

function buildCandidatePages(rawUrl) {
  const parsed = new URL(rawUrl);
  const origin = parsed.origin;
  return [
    rawUrl,
    `${origin}/contact`,
    `${origin}/contact/`,
    `${origin}/mentions-legales`,
    `${origin}/mentions-legales/`,
    `${origin}/mentions-legales.html`,
  ];
}

async function fetchHtml(rawUrl) {
  const response = await fetch(rawUrl, {
    redirect: "follow",
    headers: {
      "user-agent":
        "Mozilla/5.0 (compatible; LocalCompanyPhoneFinder/1.0; +http://localhost)",
      accept: "text/html,application/xhtml+xml",
    },
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("text/html")) {
    return "";
  }

  return response.text();
}

async function searchCompanyPhone(companyName) {
  if (!companyName || companyName.trim().length < 2) {
    throw new Error("Nom d'entreprise manquant.");
  }

  const query = `"${companyName}" telephone contact site officiel`;
  const searchUrl = `https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const searchHtml = await fetchHtml(searchUrl);
  const resultUrls = extractSearchResultUrls(searchHtml);
  const checked = [];

  for (const resultUrl of resultUrls) {
    for (const pageUrl of buildCandidatePages(resultUrl)) {
      if (checked.includes(pageUrl)) {
        continue;
      }
      checked.push(pageUrl);

      try {
        const html = await fetchHtml(pageUrl);
        const telLinks = [...html.matchAll(/href=["']tel:([^"']+)["']/gi)].map(
          (match) => match[1]
        );
        const phones = [
          ...new Set([...extractPublicPhones(telLinks.join(" ")), ...extractPublicPhones(html)]),
        ];

        if (phones.length) {
          return {
            phone: phones[0],
            phones,
            sourceUrl: pageUrl,
            searchUrl,
            checked,
          };
        }
      } catch {
        // Some sites block bots or do not expose these pages. Keep trying candidates.
      }
    }
  }

  return {
    phone: "",
    phones: [],
    sourceUrl: "",
    searchUrl,
    checked,
  };
}

function absoluteUrl(href) {
  try {
    return new URL(href, "https://www.bfmtv.com").toString();
  } catch {
    return "";
  }
}

function parseName(fullName) {
  const parts = fullName.trim().split(/\s+/);
  return {
    prenom: parts.shift() || "",
    nom: parts.join(" "),
  };
}

function pickPhones(value, phones = new Set()) {
  if (!value) {
    return phones;
  }

  if (typeof value === "string") {
    const matches = value.match(/(?:\+33|0)\s*[1-9](?:[\s.-]*\d{2}){4}/g) || [];
    for (const match of matches) {
      phones.add(match.replace(/\s+/g, " ").trim());
    }
    return phones;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      pickPhones(item, phones);
    }
    return phones;
  }

  if (typeof value === "object") {
    for (const [key, nestedValue] of Object.entries(value)) {
      if (/phone|mobile|direct|tel/i.test(key)) {
        pickPhones(nestedValue, phones);
      } else if (typeof nestedValue === "object") {
        pickPhones(nestedValue, phones);
      }
    }
  }

  return phones;
}

function lemlistAuthHeader() {
  return `Basic ${Buffer.from(`:${LEMLIST_API_KEY}`).toString("base64")}`;
}

async function fetchLemlistJson(pathname, options = {}) {
  const response = await fetch(`${LEMLIST_API_BASE}${pathname}`, {
    ...options,
    headers: {
      authorization: lemlistAuthHeader(),
      accept: "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    const message = data.message || data.error || `lemlist HTTP ${response.status}`;
    throw new Error(message);
  }

  return data;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseEpisode(anchorText, href, pageUrl) {
  const text = cleanText(anchorText);
  const beforeDescription = text.split(/\s+BFM BUSINESS PARTENAIRE\b/i)[0].trim();
  const title = beforeDescription || text;
  const titleMatch = title.match(
    /^(.+?)\s*\(([^)]+)\)\s*[:：]\s*(.+?)(?:\s*[–-]\s*(\d{2}\/\d{2}))?\s*$/u
  );

  if (!titleMatch) {
    return null;
  }

  const fullName = titleMatch[1].trim();
  const { prenom, nom } = parseName(fullName);
  const date =
    titleMatch[4] ||
    (text.match(/\b(\d{2}\/\d{2})\b/u) || [])[1] ||
    "";

  const entreprise = titleMatch[2].trim();
  const contactQuery = `${entreprise} telephone contact officiel`;
  const linkedinQuery = `${fullName} ${entreprise} LinkedIn`;

  return {
    prenom,
    nom,
    dirigeant: fullName,
    entreprise,
    titre: title.trim(),
    accroche: titleMatch[3].trim(),
    date,
    contactSearchUrl: `https://www.google.com/search?q=${encodeURIComponent(
      contactQuery
    )}`,
    linkedinSearchUrl: `https://www.google.com/search?q=${encodeURIComponent(
      linkedinQuery
    )}`,
    url: absoluteUrl(href),
    pageSource: pageUrl,
  };
}

function parseEpisodes(html, pageUrl) {
  const episodes = [];
  const seen = new Set();
  const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorRegex.exec(html))) {
    const href = match[1];
    const body = match[2];
    const text = cleanText(body);

    if (
      !href.includes("/economie/replay-emissions/objectif-croissance/") ||
      !text.includes("(") ||
      !text.includes(")")
    ) {
      continue;
    }

    const episode = parseEpisode(body, href, pageUrl);
    if (!episode || seen.has(episode.url)) {
      continue;
    }

    seen.add(episode.url);
    episodes.push(episode);
  }

  return episodes;
}

function buildPageUrls(baseUrl, start, end) {
  const urls = [];
  const parsed = new URL(baseUrl || DEFAULT_URL);
  const first = Math.min(start, end);
  const last = Math.max(start, end);

  for (let page = first; page <= last; page += 1) {
    const next = new URL(parsed.toString());
    next.pathname = next.pathname.replace(/\/page\d+\/?$/i, `/page${page}/`);
    urls.push(next.toString());
  }

  return urls;
}

function assertAllowedUrl(rawUrl) {
  const parsed = new URL(rawUrl || DEFAULT_URL);
  if (!/(^|\.)bfmtv\.com$/i.test(parsed.hostname)) {
    throw new Error("Seules les URL bfmtv.com sont autorisées.");
  }
  if (!parsed.pathname.includes("/economie/replay-emissions/objectif-croissance/")) {
    throw new Error("L'URL doit pointer vers Objectif Croissance sur BFMTV.");
  }
  return parsed.toString();
}

async function scrape(requestUrl) {
  const url = assertAllowedUrl(requestUrl.searchParams.get("url") || DEFAULT_URL);
  const start = Number(requestUrl.searchParams.get("start") || "12");
  const end = Number(requestUrl.searchParams.get("end") || String(start));

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1) {
    throw new Error("Les pages doivent être des nombres entiers positifs.");
  }
  if (Math.abs(end - start) > 25) {
    throw new Error("Limite de 26 pages par extraction pour rester raisonnable.");
  }

  const pages = buildPageUrls(url, start, end);
  const results = [];
  const errors = [];

  for (const pageUrl of pages) {
    try {
      const response = await fetch(pageUrl, {
        headers: {
          "user-agent":
            "Mozilla/5.0 (compatible; LocalBFMTVScraper/1.0; +http://localhost)",
          accept: "text/html,application/xhtml+xml",
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const html = await response.text();
      results.push(...parseEpisodes(html, pageUrl));
    } catch (error) {
      errors.push({ pageUrl, message: error.message });
    }
  }

  return {
    count: results.length,
    pages,
    errors,
    results,
  };
}

async function enrichWithKaspr(payload) {
  if (!KASPR_API_KEY) {
    throw new Error("Ajoute d'abord KASPR_API_KEY avant de lancer le serveur.");
  }

  if (!KASPR_API_URL) {
    throw new Error(
      "Ajoute KASPR_API_URL avec l'endpoint Kaspr d'enrichissement fourni par leur documentation."
    );
  }

  const response = await fetch(KASPR_API_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${KASPR_API_KEY}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      firstName: payload.prenom || "",
      lastName: payload.nom || "",
      fullName: payload.dirigeant || "",
      companyName: payload.entreprise || "",
      linkedinUrl: payload.linkedinUrl || "",
    }),
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    const message = data.message || data.error || `Kaspr HTTP ${response.status}`;
    throw new Error(message);
  }

  return {
    phones: [...pickPhones(data)],
    data,
  };
}

async function enrichWithLemlist(payload) {
  if (!LEMLIST_API_KEY) {
    throw new Error("Ajoute d'abord LEMLIST_API_KEY avant de lancer le serveur.");
  }

  const params = new URLSearchParams({
    findPhone: "true",
    linkedinEnrichment: "true",
    firstName: payload.prenom || "",
    lastName: payload.nom || "",
    companyName: payload.entreprise || "",
    jobTitle: "Dirigeant",
  });

  const created = await fetchLemlistJson(`/enrich?${params}`, { method: "POST" });
  const enrichmentId = created.id || created.enrichmentId;

  if (!enrichmentId) {
    return {
      status: "created",
      phones: [...pickPhones(created)],
      data: created,
    };
  }

  let result = created;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await sleep(attempt === 0 ? 1200 : 3000);
    result = await fetchLemlistJson(`/enrich/${encodeURIComponent(enrichmentId)}`);

    const status = String(result.enrichmentStatus || result.status || "").toLowerCase();
    const phones = [...pickPhones(result)];

    if (phones.length || status === "done" || status === "failed") {
      return {
        status: status || "done",
        enrichmentId,
        phones,
        data: result,
      };
    }
  }

  return {
    status: "pending",
    enrichmentId,
    phones: [...pickPhones(result)],
    data: result,
  };
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);

  if (requestUrl.pathname === "/api/scrape") {
    try {
      sendJson(res, 200, await scrape(requestUrl));
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (requestUrl.pathname === "/api/kaspr") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Méthode non autorisée." });
      return;
    }

    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        sendJson(res, 200, await enrichWithKaspr(payload));
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
    });
    return;
  }

  if (requestUrl.pathname === "/api/lemlist") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Methode non autorisee." });
      return;
    }

    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        sendJson(res, 200, await enrichWithLemlist(payload));
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
    });
    return;
  }

  if (requestUrl.pathname === "/api/company-phone") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Methode non autorisee." });
      return;
    }

    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        sendJson(res, 200, await searchCompanyPhone(payload.entreprise || ""));
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
    });
    return;
  }

  const safePath =
    requestUrl.pathname === "/"
      ? path.join(PUBLIC_DIR, "index.html")
      : path.normalize(path.join(PUBLIC_DIR, requestUrl.pathname));

  if (!safePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Interdit");
    return;
  }

  sendFile(res, safePath);
});

server.listen(PORT, () => {
  console.log(`BFMTV scraper prêt: http://localhost:${PORT}`);
});
