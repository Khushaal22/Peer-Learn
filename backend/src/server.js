require("dotenv").config({ path: ".env.local" });

const express = require("express");
const preferencesRouter = require("./routes/preferences");
const studyRouter = require("./routes/study");
const roomsRouter = require("./routes/rooms");
const roomRouter = require("./routes/room");

const app = express();
const host = "127.0.0.1";
const port = 3001;

app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok" });
});

app.use("/api/preferences", preferencesRouter);
app.use("/api/rooms", roomsRouter);
app.use("/api/room", roomRouter);
app.use("/api", studyRouter);

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "Not found." });
});

app.use((error, _request, response, _next) => {
  if (error.type === "entity.parse.failed") {
    return response.status(400).json({ error: "Invalid JSON body." });
  }

  if (error.type === "entity.too.large") {
    return response.status(413).json({ error: "Request body is too large." });
  }

  if (error.status >= 400 && error.status < 500) {
    return response.status(error.status).json({ error: "Invalid request." });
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
