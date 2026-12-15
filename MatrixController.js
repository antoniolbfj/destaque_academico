function getMatrixAdminContext(authToken) {
  return MatrixService.getAdminContext(SessionService.requireUser(authToken));
}
function saveMatrix(authToken, payload) {
  return MatrixService.save(SessionService.requireUser(authToken), payload);
}
function setMatrixStatus(authToken, payload) {
  return MatrixService.setStatus(SessionService.requireUser(authToken), payload);
}
