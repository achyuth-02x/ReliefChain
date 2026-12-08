/* Deploys ReliefLedger and writes the address + ABI to deployments/<network>.json,
 * which the backend reads automatically. */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  const Ledger = await hre.ethers.getContractFactory("ReliefLedger");
  const ledger = await Ledger.deploy();
  await ledger.waitForDeployment();
  const address = await ledger.getAddress();
  const network = hre.network.name;
  const { chainId } = await hre.ethers.provider.getNetwork();

  const artifact = await hre.artifacts.readArtifact("ReliefLedger");
  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const out = {
    network,
    chainId: Number(chainId),
    address,
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
    abi: artifact.abi,
  };
  fs.writeFileSync(path.join(outDir, `${network}.json`), JSON.stringify(out, null, 2));
  console.log(`ReliefLedger deployed to ${address} on ${network} (chainId ${chainId})`);
  console.log(`Deployment info written to blockchain/deployments/${network}.json`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
