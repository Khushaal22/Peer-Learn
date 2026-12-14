require("dotenv").config({ path: ".env.local" });

const express = require("express");
const preferencesRouter = require("./routes/preferences");
const studyRouter = require("./routes/study");
const roomsRouter = require("./routes/rooms");

const app = express();
const host = "127.0.0.1";
const port = 3001;

app.use(express.json());

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok" });
});

app.use("/api/preferences", preferencesRouter);
app.use("/api/rooms", roomsRouter);
app.use("/api", studyRouter);

app.use((error, _request, response, _next) => {
  if (error.type === "entity.parse.failed") {
    return response.status(400).json({ error: "Invalid JSON body." });
  }

  console.error(error.message);
  return response.status(500).json({ error: "Unexpected server error." });
});

if (require.main === module) {
  app.listen(port, host, () => {
    console.log(`StudyRoom API running at http://${host}:${port}`);
  });
}

module.exports = app;
