/* Hardhat 2 configuration for ReliefLedger.
 * The Solidity compiler is loaded from the `solc` npm package (solc-js),
 * so compiling works offline and needs no download from binaries.soliditylang.org.
 */
require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env"), quiet: true });

const path = require("path");
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

const SOLC_VERSION = require("solc/package.json").version; // pinned to 0.8.28

subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, hre, runSuper) => {
  if (args.solcVersion !== SOLC_VERSION) return runSuper();
  const solc = require("solc");
  return {
    compilerPath: path.join(path.dirname(require.resolve("solc/package.json")), "soljson.js"),
    isSolcJs: true,
    version: SOLC_VERSION,
    longVersion: solc.version(),
  };
});

const networks = {
  hardhat: { chainId: 31337 },
  localhost: { url: process.env.CHAIN_RPC_URL || "http://127.0.0.1:8545", chainId: 31337 },
};

// Optional public testnet (Sepolia). Only enabled when both variables are set.
if (process.env.SEPOLIA_RPC_URL && process.env.CHAIN_PRIVATE_KEY) {
  networks.sepolia = {
    url: process.env.SEPOLIA_RPC_URL,
    accounts: [process.env.CHAIN_PRIVATE_KEY],
    chainId: 11155111,
  };
}

module.exports = {
  solidity: { version: SOLC_VERSION, settings: { optimizer: { enabled: true, runs: 200 } } },
  networks,
};
