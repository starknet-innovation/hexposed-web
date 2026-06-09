import { RpcProvider } from "starknet";
const p = new RpcProvider({ nodeUrl: "https://mainnet.nodes.starknet.org/rpc/v0_10" });
const W = "0x046e460252f57769cfeb9e82c1426e9a8c253b5b9fdc2b07c27dee8820eebcdf";
const ids = {
  v2: "0x1d1144bb2138366ff28d8e9ab57456b1d332ac42196230c3a602003c89872",
  v1: "0x68cfd18b92d1907b8ba3cc324900277f5a3622099431ea85dd8089255e4181",
};
for (const [name, id] of Object.entries(ids)) {
  try {
    const r = await p.callContract({ contractAddress: W, entrypoint: "supports_interface", calldata: [id] });
    console.log(`supports_interface(${name}) ->`, r);
  } catch (e) { console.log(`supports_interface(${name}) ERR`, e.message?.slice(0,120)); }
}
