const cheerio = require("cheerio");

const HHL_TEAM_URL = "https://www.hhl.ee/teams/tallinn-capitals/";

function parseDateValue(dateStr) {
  const m = dateStr.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return Number.MAX_SAFE_INTEGER;
  return new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00Z`).getTime();
}

function cleanText(el, $) {
  return $(el).text().replace(/\s+/g, " ").trim();
}

function normalizeTeamName(name) {
  return (name || "")
    .replace(/\s+[A-Z]{2,4}$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

exports.handler = async function () {
  try {
    const response = await fetch(HHL_TEAM_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "et-EE,et;q=0.9,ru;q=0.8,en;q=0.7"
      }
    });

    if (!response.ok) {
      throw new Error(`HHL responded with status ${response.status}`);
    }

    const html = await response.text();
    const $ = cheerio.load(html);
    const matches = [];
    const seenKeys = new Set();

    function addMatch(item) {
      const home = normalizeTeamName(item.home);
      const away = normalizeTeamName(item.away);
      if (!home || !away) return;

      const key = `${home.toLowerCase()}|${away.toLowerCase()}|${item.dateRu}|${item.time}|${item.round}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      matches.push({
        ...item,
        home,
        away
      });
    }

    $("table tr").each((_, row) => {
      const cells = $(row)
        .find("td")
        .map((__, el) => cleanText(el, $))
        .get()
        .filter(Boolean);

      if (cells.length < 3) return;

      const rowText = cells.join(" | ");
      if (!rowText.includes("Capitals")) return;

      const fullStr = cells.join(" ");
      const dateMatch = fullStr.match(/(\d{2}\.\d{2}\.\d{4})/);
      const clockMatch = fullStr.match(/(\d{2}:\d{2})/);

      const scoreCell = cells.find(c => /^\d{1,2}\s*:\s*\d{1,2}$/.test(c) && !/^\d{1,2}:\d{2}$/.test(c));
      const allCellsText = cells.join(" · ");
      const spacedScoreMatch = allCellsText.match(/(?:^|\s)(\d{1,2})\s+:\s+(\d{1,2})(?:\s|$|·)/);
      const rawScoreMatch = scoreCell
        ? scoreCell.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/)
        : spacedScoreMatch;

      let homeTeam = "";
      let awayTeam = "";

      const vsCell = cells.find(c => /\bvs\b/i.test(c) && c.includes("Capitals"));
      if (vsCell) {
        const parts = vsCell.split(/\s+vs\s+/i);
        if (parts.length === 2) {
          homeTeam = normalizeTeamName(parts[0]);
          awayTeam = normalizeTeamName(parts[1]);
        }
      }

      if (!homeTeam || !awayTeam) {
        const teamCandidates = cells.filter(
          c =>
            c.length > 2 &&
            !/^\d+$/.test(c) &&
            !/^\d{2}\.\d{2}\.\d{4}$/.test(c) &&
            !/^\d{2}:\d{2}$/.test(c) &&
            !/^\d{1,2}\s*[:\-]\s*\d{1,2}$/.test(c) &&
            !/^(Tulemas|Lõppenud|Täpsustamisel|Vaata|4\.grupp|grupp)$/i.test(c) &&
            !c.includes("Jäähall") &&
            !c.includes("Hall ")
        );
        if (teamCandidates.length >= 2) {
          homeTeam = normalizeTeamName(teamCandidates[0]);
          awayTeam = normalizeTeamName(teamCandidates[1]);
        }
      }

      if (!homeTeam || !awayTeam) return;

      const voorCell = cells.find(c => /^\d{1,2}$/.test(c));
      const voorNum = voorCell ? parseInt(voorCell, 10) : null;
      const roundNum = voorNum !== null ? (voorNum >= 8 ? 2 : 1) : 1;

      const arenaCell = cells.find(c => c.includes("Jäähall") || c.includes("Hall ")) || "Tallinn";

      const isUpcomingMarker = /Tulemas/i.test(fullStr);
      const isFinishedMarker = /Lõppenud/i.test(fullStr);
      const isPlayed = Boolean(rawScoreMatch) && !isUpcomingMarker && (isFinishedMarker || Boolean(scoreCell) || Boolean(spacedScoreMatch));

      let resultType = null;
      if (isPlayed) {
        const homeGoals = parseInt(rawScoreMatch[1], 10);
        const awayGoals = parseInt(rawScoreMatch[2], 10);
        const capitalsAreHome = homeTeam.includes("Capitals");

        if (homeGoals === awayGoals) {
          resultType = "draw";
        } else if (
          (capitalsAreHome && homeGoals > awayGoals) ||
          (!capitalsAreHome && awayGoals > homeGoals)
        ) {
          resultType = "win";
        } else {
          resultType = "loss";
        }
      }

      const hasTbd = /Täpsustamisel/i.test(fullStr) || !dateMatch;

      addMatch({
        status: isPlayed ? "played" : "upcoming",
        resultType,
        dateRu: hasTbd ? "TBD" : dateMatch[1],
        dateEst: hasTbd ? "TBD" : dateMatch[1],
        time: clockMatch ? clockMatch[1] : "TBD",
        round: roundNum,
        home: homeTeam,
        away: awayTeam,
        score: isPlayed ? `${rawScoreMatch[1]} : ${rawScoreMatch[2]}` : (clockMatch ? clockMatch[1] : "— : —"),
        arena: arenaCell.replace(/Vaata$/i, "").trim()
      });
    });

    const opponents = [
      "Hambutud Kiskjad",
      "ZaryaD-Baltic",
      "Kurase Hulged",
      "G4S Hokiklubi",
      "Storm TLN",
      "SNSK 2"
    ];

    $("tr, div, li, article").each((_, el) => {
      const text = cleanText(el, $);
      if (!text.includes("Capitals") || text.length > 500) return;

      const dateMatch = text.match(/(\d{2}\.\d{2}\.\d{4})/);
      if (!dateMatch) return;

      const opp = opponents.find(name => text.includes(name));
      if (!opp) return;

      const clockMatch = text.match(/(\d{2}:\d{2})/);
      const scoreMatch = text.match(/(?:^|\s)(\d{1,2})\s+:\s+(\d{1,2})(?:\s|$)/);
      const isUpcomingMarker = /Tulemas/i.test(text);
      const isFinished = (/Lõppenud/i.test(text) || Boolean(scoreMatch)) && !isUpcomingMarker;

      const capitalsIndex = text.indexOf("Capitals");
      const oppIndex = text.indexOf(opp);
      const isCapitalsHome = capitalsIndex < oppIndex;

      const homeTeam = isCapitalsHome ? "Tallinn Capitals Winz" : opp;
      const awayTeam = isCapitalsHome ? opp : "Tallinn Capitals Winz";
      const arenaMatch = text.match(/([A-Za-zÄÖÜÕäöüõ\s]+Jäähall(?:\s*·\s*Hall\s*[A-Za-z0-9]+)?)/);

      let resultType = null;
      if (isFinished && scoreMatch) {
        const g1 = parseInt(scoreMatch[1], 10);
        const g2 = parseInt(scoreMatch[2], 10);
        if (g1 === g2) resultType = "draw";
        else if ((isCapitalsHome && g1 > g2) || (!isCapitalsHome && g2 > g1)) resultType = "win";
        else resultType = "loss";
      }

      addMatch({
        status: isFinished ? "played" : "upcoming",
        resultType,
        dateRu: dateMatch[1],
        dateEst: dateMatch[1],
        time: clockMatch ? clockMatch[1] : "TBD",
        round: 1,
        home: homeTeam,
        away: awayTeam,
        score: isFinished && scoreMatch ? `${scoreMatch[1]} : ${scoreMatch[2]}` : (clockMatch ? clockMatch[1] : "— : —"),
        arena: arenaMatch ? arenaMatch[1].trim() : "Tallinn"
      });
    });

    matches.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "played" ? -1 : 1;
      }
      if (a.status === "played" && b.status === "played") {
        return parseDateValue(b.dateRu) - parseDateValue(a.dateRu);
      }
      return parseDateValue(a.dateRu) - parseDateValue(b.dateRu);
    });

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store, max-age=0"
      },
      body: JSON.stringify({
        updatedAt: new Date().toISOString(),
        totalFound: matches.length,
        matches
      })
    };
  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: error.message })
    };
  }
};
