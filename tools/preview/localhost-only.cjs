// Preview: Foundry escucha en toda la red y no permite cambiarlo. Se carga con `node --require` y limita
// el servidor a esta PC, sin tocar la instalación de Foundry.
const net = require("node:net");
const listen = net.Server.prototype.listen;

net.Server.prototype.listen = function (target, ...rest) {
  if (target !== null && typeof target === "object" && "port" in target) {
    return listen.call(this, { ...target, host: "127.0.0.1" }, ...rest);
  }
  if (typeof target === "number" || /^\d+$/.test(target)) {
    const callback = rest.find(argument => typeof argument === "function");
    return listen.call(this, { port: Number(target), host: "127.0.0.1" }, ...(callback ? [callback] : []));
  }
  return listen.call(this, target, ...rest);
};
