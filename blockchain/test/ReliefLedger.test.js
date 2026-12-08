const { expect } = require("chai");
const { ethers } = require("hardhat");

const ref = (s) => ethers.sha256(ethers.toUtf8Bytes(s));
const E = { Created: 0, Allocated: 1, Dispatched: 2, Arrived: 3, Distributed: 4, Confirmed: 5 };

describe("ReliefLedger", () => {
  let ledger, owner, stranger;
  const R = ref("resource-1");
  const A = ref("allocation-1");
  const ZERO = ethers.ZeroHash;

  beforeEach(async () => {
    [owner, stranger] = await ethers.getSigners();
    ledger = await (await ethers.getContractFactory("ReliefLedger")).deploy();
  });

  it("records a full resource lifecycle as a linked chain", async () => {
    await expect(ledger.recordEvent(R, ZERO, E.Created, ref("d0"), 0))
      .to.emit(ledger, "EventRecorded")
      .withArgs(1, R, ZERO, E.Created, ref("d0"), 0, owner.address);
    let prev = 1n;
    for (const [i, t] of [E.Allocated, E.Dispatched, E.Arrived, E.Distributed, E.Confirmed].entries()) {
      await ledger.recordEvent(R, A, t, ref(`d${i + 1}`), prev);
      prev = await ledger.latestEventByResource(R);
    }
    expect(await ledger.eventCount()).to.equal(6n);
    const last = await ledger.getReliefEvent(6);
    expect(last.previousEventId).to.equal(5n);
    expect(last.eventType).to.equal(E.Confirmed);
    expect(await ledger.allocationStage(A)).to.equal(5);
  });

  it("verifies stored hashes and rejects tampered ones", async () => {
    await ledger.recordEvent(R, ZERO, E.Created, ref("original"), 0);
    expect(await ledger.verify(1, ref("original"))).to.equal(true);
    expect(await ledger.verify(1, ref("tampered"))).to.equal(false);
    expect(await ledger.verify(99, ref("original"))).to.equal(false);
  });

  it("rejects broken chains, skipped steps and repeated steps", async () => {
    await ledger.recordEvent(R, ZERO, E.Created, ref("d0"), 0);
    await expect(ledger.recordEvent(R, A, E.Allocated, ref("d1"), 0))
      .to.be.revertedWithCustomError(ledger, "BrokenChain").withArgs(1, 0);
    await expect(ledger.recordEvent(R, A, E.Dispatched, ref("d1"), 1))
      .to.be.revertedWithCustomError(ledger, "InvalidStage");
    await ledger.recordEvent(R, A, E.Allocated, ref("d1"), 1);
    await expect(ledger.recordEvent(R, A, E.Allocated, ref("d2"), 2))
      .to.be.revertedWithCustomError(ledger, "InvalidStage");
    await expect(ledger.recordEvent(R, ZERO, E.Created, ref("again"), 2))
      .to.be.revertedWithCustomError(ledger, "ResourceAlreadyCreated");
    await expect(ledger.recordEvent(ref("nope"), A, E.Allocated, ref("x"), 0))
      .to.be.revertedWithCustomError(ledger, "UnknownResource");
    await expect(ledger.recordEvent(ref("r2"), ZERO, E.Created, ZERO, 0))
      .to.be.revertedWithCustomError(ledger, "EmptyHash");
  });

  it("only lets authorised recorders write", async () => {
    await expect(ledger.connect(stranger).recordEvent(R, ZERO, E.Created, ref("d0"), 0))
      .to.be.revertedWithCustomError(ledger, "NotRecorder");
    await expect(ledger.connect(stranger).setRecorder(stranger.address, true))
      .to.be.revertedWithCustomError(ledger, "NotOwner");
    await ledger.setRecorder(stranger.address, true);
    await ledger.connect(stranger).recordEvent(R, ZERO, E.Created, ref("d0"), 0);
    expect((await ledger.getReliefEvent(1)).recorder).to.equal(stranger.address);
  });

  it("keeps independent allocations of the same resource on one chain", async () => {
    const A2 = ref("allocation-2");
    await ledger.recordEvent(R, ZERO, E.Created, ref("d0"), 0);
    await ledger.recordEvent(R, A, E.Allocated, ref("a1"), 1);
    await ledger.recordEvent(R, A2, E.Allocated, ref("b1"), 2);
    await ledger.recordEvent(R, A, E.Dispatched, ref("a2"), 3);
    expect(await ledger.allocationStage(A)).to.equal(2);
    expect(await ledger.allocationStage(A2)).to.equal(1);
    expect(await ledger.latestEventByResource(R)).to.equal(4n);
  });
});
