const { createUserClient } = require("../config/supabase");

function requireUser(signInMessage) {
  return async function authenticate(request, response, next) {
    const match = request.get("Authorization")?.match(/^Bearer\s+(\S+)$/i);

    if (!match) {
      return response.status(401).json({ error: signInMessage });
    }

    const token = match[1];
    const supabase = createUserClient(token);
    const { data, error } = await supabase.auth.getUser(token);

    if (error?.status >= 500 || (error && !error.status)) {
      return response.status(503).json({
        error: "Authentication is unavailable.",
      });
    }

    if (error || !data?.user) {
      return response.status(401).json({
        error: "Invalid or expired access token.",
      });
    }

    response.locals.supabase = supabase;
    response.locals.userId = data.user.id;
    next();
  };
}

module.exports = requireUser;