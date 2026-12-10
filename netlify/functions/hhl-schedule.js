const cheerio = require("cheerio");

const HHL_TEAM_URL = "https://www.hhl.ee/teams/tallinn-capitals/";

function parseDateValue(dateStr) {
  const m = dateStr.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return Number.MAX_SAFE_INTEGER;
  return new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00Z`).getTime();
}

exports.handler = async function () {
  try {
    const response = await fetch(HHL_TEAM_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; TallinnCapitalsSync/1.0)"
      }
    });

    if (!response.ok) {
      throw new Error(`HHL responded with status ${response.status}`);
    }

    const html = await response.text();
    const $ = cheerio.load(html);
    const matches = [];

    // 1. Парсинг таблицы "Kõik hooaja mängud" (назначенные и сыгранные матчи)
    $("table tr").each((_, row) => {
      const cells = $(row)
        .find("td")
        .map((__, el) => $(el).text().trim().replace(/\s+/g, " "))
        .get();

      if (cells.length < 4) return;

      // Вариант А: строка таблицы назначенных игр [Mäng, Aeg, Tulemus, Grupp, Areen, ...]
      // На hhl.ee в столбце Mäng: "ZaryaD-Baltic vs Tallinn Capitals Winz"
      // В столбце Aeg: "13.12.2026 21:00"
      // В столбце Tulemus: "Tulemas" или "2 : 0"
      const matchCol = cells[0] || "";
      const timeCol = cells[1] || "";

      if (matchCol.includes(" vs ") && matchCol.includes("Capitals")) {
        const [homeRaw, awayRaw] = matchCol.split(" vs ").map(s => s.trim());
        const dateMatch = timeCol.match(/(\d{2}\.\d{2}\.\d{4})/);
        const clockMatch = timeCol.match(/(\d{2}:\d{2})/);

        const resultCol = cells[2] || "";
        const arenaCol = cells[4] || cells[3] || "Tallinn";

        const scoreMatch = resultCol.match(/(\d+)\s*[:\-]\s*(\d+)/);
        const isPlayed = Boolean(scoreMatch);

        let resultType = null;
        if (isPlayed) {
          const homeGoals = parseInt(scoreMatch[1], 10);
          const awayGoals = parseInt(scoreMatch[2], 10);
          const capitalsAreHome = homeRaw.includes("Capitals");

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

        matches.push({
          status: isPlayed ? "played" : "upcoming",
          resultType,
          dateRu: dateMatch ? dateMatch[1] : "TBD",
          dateEst: dateMatch ? dateMatch[1] : "TBD",
          time: clockMatch ? clockMatch[1] : "TBD",
          round: 1,
          home: homeRaw,
          away: awayRaw,
          score: isPlayed ? `${scoreMatch[1]} : ${scoreMatch[2]}` : "— : —",
          arena: arenaCol.replace(/Vaata$/i, "").trim() || "Tallinn"
        });
        return;
      }

      // Вариант Б: таблица "Kuupäevata mängud" [Voor, Kodumeeskond, Külalismeeskond, Kuupäev]
      if (
        cells.length >= 4 &&
        /^\d+$/.test(cells[0]) &&
        (cells[1].includes("Capitals") || cells[2].includes("Capitals"))
      ) {
        const voorNum = parseInt(cells[0], 10);
        const roundNum = voorNum >= 8 ? 2 : 1;
        matches.push({
          status: "upcoming",
          resultType: null,
          dateRu: "TBD",
          dateEst: "TBD",
          time: "TBD",
          round: roundNum,
          home: cells[1],
          away: cells[2],
          score: "— : —",
          arena: "Tallinn"
        });
      }
    });

    // Сортируем: сначала сыгранные, затем ближайшие по дате, в конце игры без даты (TBD)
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
        "Cache-Control": "public, max-age=1800"
      },
      body: JSON.stringify({
        updatedAt: new Date().toISOString(),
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
