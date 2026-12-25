// This computer's address on the local network, for testing the app on a phone over Wi-Fi.
import { networkInterfaces } from "node:os";

export function lanAddress() {
  const found = Object.entries(networkInterfaces())
    .filter(([name]) => !/vEthernet|WSL|docker|loopback|VirtualBox|VMware/i.test(name))
    .flatMap(([name, list]) => list.filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).map((a) => ({ name, address: a.address })));
  return (found.find((f) => /wi-?fi|wlan/i.test(f.name)) ?? found[0])?.address;
}
