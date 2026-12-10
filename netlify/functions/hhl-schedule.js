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
      const key = `${item.home}|${item.away}|${item.dateRu}|${item.time}|${item.round}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      matches.push(item);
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

      const allCellsText = cells.join(" · ");
      const scoreMatch = allCellsText.match(/(?:^|\s)(\d{1,2})\s*[:\-]\s*(\d{1,2})(?:\s|$|·)/);

      let homeTeam = "";
      let awayTeam = "";

      const vsCell = cells.find(c => /\bvs\b/i.test(c) && c.includes("Capitals"));
      if (vsCell) {
        const parts = vsCell.split(/\s+vs\s+/i);
        if (parts.length === 2) {
          homeTeam = parts[0].replace(/\s+[A-Z]{2,4}$/, "").trim();
          awayTeam = parts[1].replace(/\s+[A-Z]{2,4}$/, "").trim();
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
          homeTeam = teamCandidates[0];
          awayTeam = teamCandidates[1];
        }
      }

      if (!homeTeam || !awayTeam) return;

      const voorCell = cells.find(c => /^\d{1,2}$/.test(c));
      const voorNum = voorCell ? parseInt(voorCell, 10) : null;
      const roundNum = voorNum !== null ? (voorNum >= 8 ? 2 : 1) : 1;

      const arenaCell = cells.find(c => c.includes("Jäähall") || c.includes("Hall ")) || "Tallinn";
      const isPlayed = Boolean(scoreMatch);

      let resultType = null;
      if (isPlayed) {
        const homeGoals = parseInt(scoreMatch[1], 10);
        const awayGoals = parseInt(scoreMatch[2], 10);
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
        score: isPlayed ? `${scoreMatch[1]} : ${scoreMatch[2]}` : "— : —",
        arena: arenaCell.replace(/Vaata$/i, "").trim()
      });
    });

    matches.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "played" ? -1 : 1;
      }
      return parseDateValue(a.dateRu) - parseDateValue(b.dateRu);
    });

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300"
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
