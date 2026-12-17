const fs = require("fs");
const path = require("path");
const { ethers, network, artifacts } = require("hardhat");

const LOCAL_CHAIN_ID = 31337n;
const Kind = { Vaccination: 0, Meal: 1, Training: 2 };

const send = async (txPromise) => (await txPromise).wait();

function sealNote(petId, note) {
  const salt = ethers.hexlify(ethers.randomBytes(32));
  const hash = ethers.solidityPackedKeccak256(["bytes32", "string"], [salt, note]);
  return { petId, note, salt, hash };
}

async function main() {
  const signers = await ethers.getSigners();
  const admin = signers[0];
  const { chainId } = await ethers.provider.getNetwork();
  const local = chainId === LOCAL_CHAIN_ID;
  const vet = local ? signers[1] : admin;
  const owner = local ? signers[2] : admin;

  const balance = await ethers.provider.getBalance(admin.address);
  console.log(`Deployer ${admin.address} on ${network.name} (chainId ${chainId}), balance ${ethers.formatEther(balance)} ETH`);
  if (balance === 0n) throw new Error("Deployer has no ETH. Fund it from a faucet first.");

  const pela = await ethers.deployContract("Pela", [admin.address]);
  await pela.waitForDeployment();
  const address = await pela.getAddress();
  const deployTx = pela.deploymentTransaction();
  console.log(`Pela deployed to ${address}`);

  await send(pela.grantRole(await pela.EDITOR_ROLE(), vet.address));
  await send(pela.grantRole(await pela.VIEWER_ROLE(), owner.address));

  const asOwner = pela.connect(owner);
  await send(asOwner.registerPet("Pechi", "Belgian Malinois", 0));
  await send(asOwner.registerPet("Bella", "Mixed breed (rescued stray)", 0));
  await send(asOwner.setEditor(1, vet.address, true));
  await send(asOwner.setEditor(2, vet.address, true));

  const asVet = pela.connect(vet);
  const seedNotes = [
    { ...sealNote(1, "Nailed the recall drill. Very proud boy."), kind: Kind.Training },
    { ...sealNote(2, "Rabies booster given."), kind: Kind.Vaccination },
  ];
  for (const s of seedNotes) await send(asVet.addCareLog(s.petId, s.kind, s.hash));
  console.log(`Seeded Pechi & Bella. admin=${admin.address} vet=${vet.address} owner=${owner.address}`);

  const { abi } = await artifacts.readArtifact("Pela");

  const webOut = path.join(__dirname, "..", "..", "web-app", "src", "lib", "contract.json");
  fs.mkdirSync(path.dirname(webOut), { recursive: true });
  fs.writeFileSync(webOut, JSON.stringify({ address, chainId: Number(chainId), abi }, null, 2));
  console.log(`ABI + address written to ${webOut}`);

  const seedOut = path.join(__dirname, "..", "..", "web-app", ".pela-seed-notes.json");
  fs.writeFileSync(seedOut, JSON.stringify({ chainId: Number(chainId), address, author: vet.address, notes: seedNotes }, null, 2));
  console.log(`Seed stamp notes written to ${seedOut}; the web server imports and encrypts them on its next start`);

  if (!local) {
    const record = path.join(__dirname, "..", "deployments", `${network.name}.json`);
    fs.mkdirSync(path.dirname(record), { recursive: true });
    fs.writeFileSync(
      record,
      JSON.stringify(
        { network: network.name, chainId: Number(chainId), address, admin: admin.address, txHash: deployTx?.hash, deployedAt: new Date().toISOString() },
        null,
        2,
      ),
    );
    console.log(`Deployment recorded in ${record}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
