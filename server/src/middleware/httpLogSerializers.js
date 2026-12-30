export const httpLogSerializers = {
  req(req) {
    return {
      id: req.id,
      method: req.method,
      url: req.url?.split("?")[0],
    };
  },

  res(res) {
    return {
      statusCode: res.statusCode,
    };
  },

  err(err) {
    return {
      type: err.type,
    };
  },
};
