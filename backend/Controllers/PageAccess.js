export function createPageUserAccess(connection) {
  if (!connection || typeof connection.query !== "function") {
    throw new TypeError("A database connection is required.");
  }

  return (request, response) => {
    const SQLQuery = "SELECT * FROM pages WHERE url = ? AND published = TRUE";
    connection.query(SQLQuery, [request.params.page_url], (error, result) => {
      if (error) {
        return response.status(500).json({ Status: false, Error: "Get page failed." });
      }
      if (!result.length) {
        return response.status(404).json({ Status: false, Error: "Published page not found." });
      }
      return response.json({ Status: true, Result: result });
    });
  };
}
