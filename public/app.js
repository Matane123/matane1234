const form = document.querySelector("#scrapeForm");
const statusEl = document.querySelector("#status");
const errorsEl = document.querySelector("#errors");
const rowsEl = document.querySelector("#rows");
const csvButton = document.querySelector("#downloadCsv");
const jsonButton = document.querySelector("#downloadJson");

let currentRows = [];

function setStatus(message) {
  statusEl.textContent = message;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderErrors(errors) {
  if (!errors.length) {
    errorsEl.hidden = true;
    errorsEl.textContent = "";
    return;
  }

  errorsEl.hidden = false;
  errorsEl.innerHTML = errors
    .map(
      (error) =>
        `<div><strong>${escapeHtml(error.pageUrl)}</strong> : ${escapeHtml(
          error.message
        )}</div>`
    )
    .join("");
}

function renderRows(rows) {
  rowsEl.innerHTML = "";

  if (!rows.length) {
    rowsEl.innerHTML =
      '<tr class="empty"><td colspan="8">Aucune émission trouvée.</td></tr>';
    csvButton.disabled = true;
    jsonButton.disabled = true;
    return;
  }

  rowsEl.innerHTML = rows
    .map(
      (row, index) => `
        <tr>
          <td>${escapeHtml(row.prenom)}</td>
          <td>${escapeHtml(row.nom)}</td>
          <td>${escapeHtml(row.entreprise)}</td>
          <td>${escapeHtml(row.date)}</td>
          <td class="contactLinks">
            <a href="${escapeHtml(row.contactSearchUrl)}" target="_blank" rel="noreferrer">Téléphone entreprise</a>
            <a href="${escapeHtml(row.linkedinSearchUrl)}" target="_blank" rel="noreferrer">LinkedIn</a>
          </td>
          <td class="phoneCell">
            <button type="button" data-phone-index="${index}">Trouver</button>
            <span data-phone-result="${index}">${escapeHtml(row.telephonePublic || "")}</span>
          </td>
          <td class="lemlistCell">
            <button type="button" data-lemlist-index="${index}">lemlist</button>
            <span data-lemlist-result="${index}">${escapeHtml(row.telephoneLemlist || "")}</span>
          </td>
          <td><a href="${escapeHtml(row.url)}" target="_blank" rel="noreferrer">${escapeHtml(row.titre)}</a></td>
        </tr>
      `
    )
    .join("");

  csvButton.disabled = false;
  jsonButton.disabled = false;
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function toCsv(rows) {
  const headers = [
    "prenom",
    "nom",
    "dirigeant",
    "entreprise",
    "telephone",
    "telephoneLemlist",
    "lemlistEnrichmentId",
    "telephonePublic",
    "telephonePublicSource",
    "date",
    "contactSearchUrl",
    "linkedinSearchUrl",
    "url",
  ];
  const csvRows = [headers.join(",")];

  for (const row of rows) {
    csvRows.push(
      headers
        .map((header) => {
          const value = String(row[header] ?? "").replaceAll('"', '""');
          return `"${value}"`;
        })
        .join(",")
    );
  }

  return csvRows.join("\n");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const params = new URLSearchParams(data);

  setStatus("Extraction en cours...");
  renderErrors([]);
  csvButton.disabled = true;
  jsonButton.disabled = true;

  try {
    const response = await fetch(`/api/scrape?${params}`);
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Erreur pendant l'extraction.");
    }

    currentRows = payload.results;
    renderRows(currentRows);
    renderErrors(payload.errors || []);
    setStatus(`${payload.count} émission(s) récupérée(s).`);
  } catch (error) {
    currentRows = [];
    renderRows([]);
    setStatus(error.message);
  }
});

csvButton.addEventListener("click", () => {
  download("objectif-croissance.csv", toCsv(currentRows), "text/csv;charset=utf-8");
});

jsonButton.addEventListener("click", () => {
  download(
    "objectif-croissance.json",
    JSON.stringify(currentRows, null, 2),
    "application/json;charset=utf-8"
  );
});

rowsEl.addEventListener("click", async (event) => {
  const phoneButton = event.target.closest("[data-phone-index]");
  if (phoneButton) {
    const index = Number(phoneButton.dataset.phoneIndex);
    const row = currentRows[index];
    const resultEl = rowsEl.querySelector(`[data-phone-result="${index}"]`);

    phoneButton.disabled = true;
    resultEl.textContent = "Recherche...";

    try {
      const response = await fetch("/api/company-phone", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(row),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error || "Erreur téléphone.");
      }

      const phone = payload.phone || "Aucun numéro public trouvé";
      currentRows[index].telephonePublic = phone;
      currentRows[index].telephonePublicSource = payload.sourceUrl || "";
      resultEl.innerHTML = payload.sourceUrl
        ? `<a href="${escapeHtml(payload.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(phone)}</a>`
        : escapeHtml(phone);
    } catch (error) {
      resultEl.textContent = error.message;
    } finally {
      phoneButton.disabled = false;
    }

    return;
  }

  const button = event.target.closest("[data-lemlist-index]");
  if (!button) {
    return;
  }

  const index = Number(button.dataset.lemlistIndex);
  const row = currentRows[index];
  const resultEl = rowsEl.querySelector(`[data-lemlist-result="${index}"]`);

  button.disabled = true;
  resultEl.textContent = "Enrichissement...";

  try {
    const response = await fetch("/api/lemlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(row),
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Erreur Kaspr.");
    }

    const phone =
      (payload.phones || [])[0] ||
      (payload.status === "pending"
        ? "Résultat encore en attente"
        : "Aucun numéro trouvé");
    currentRows[index].telephoneLemlist = phone;
    currentRows[index].lemlistEnrichmentId = payload.enrichmentId || "";
    resultEl.textContent = phone;
  } catch (error) {
    resultEl.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
