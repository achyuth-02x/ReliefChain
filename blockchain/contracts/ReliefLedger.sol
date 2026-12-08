// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ReliefLedger
/// @notice Tamper-evident audit trail for disaster relief resources.
/// @dev Only non-sensitive references and SHA-256 hashes are stored on-chain.
///      Victim details, contact data and photographs NEVER go on-chain; the
///      backend stores them off-chain and anchors only their hashes here.
contract ReliefLedger {
    enum EventType {
        ResourceCreated,     // 0  stock line created in a warehouse
        ResourceAllocated,   // 1  quantity reserved for a destination
        ResourceDispatched,  // 2  vehicle left the warehouse
        VehicleArrived,      // 3  vehicle reached the destination
        ResourceDistributed, // 4  goods handed out to affected people
        DeliveryConfirmed    // 5  recipient / authorised worker confirmed receipt
    }

    struct ReliefEvent {
        uint256 id;
        bytes32 resourceRef;     // sha256(resource UUID) – no personal data
        bytes32 allocationRef;   // sha256(allocation UUID) or 0x0 for ResourceCreated
        EventType eventType;
        bytes32 dataHash;        // sha256 of the canonical off-chain record
        uint256 previousEventId; // previous event for the same resource (0 = first)
        uint64 timestamp;
        address recorder;
    }

    address public owner;
    mapping(address => bool) public recorders;

    uint256 public eventCount;
    mapping(uint256 => ReliefEvent) private events_;
    mapping(bytes32 => uint256) public latestEventByResource;
    mapping(bytes32 => uint8) public allocationStage; // last lifecycle stage reached (1..5)
    mapping(bytes32 => bool) public resourceExists;

    event EventRecorded(
        uint256 indexed id,
        bytes32 indexed resourceRef,
        bytes32 indexed allocationRef,
        EventType eventType,
        bytes32 dataHash,
        uint256 previousEventId,
        address recorder
    );
    event RecorderUpdated(address indexed account, bool allowed);

    error NotOwner();
    error NotRecorder();
    error BrokenChain(uint256 expectedPrevious, uint256 givenPrevious);
    error InvalidStage(uint8 currentStage, EventType attempted);
    error UnknownResource();
    error ResourceAlreadyCreated();
    error EmptyHash();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyRecorder() {
        if (!recorders[msg.sender]) revert NotRecorder();
        _;
    }

    constructor() {
        owner = msg.sender;
        recorders[msg.sender] = true;
        emit RecorderUpdated(msg.sender, true);
    }

    function setRecorder(address account, bool allowed) external onlyOwner {
        recorders[account] = allowed;
        emit RecorderUpdated(account, allowed);
    }

    /// @notice Record one lifecycle event. Enforces a per-resource hash chain and
    ///         the allocation lifecycle order Allocated → Dispatched → Arrived →
    ///         Distributed → Confirmed, so steps cannot be skipped or repeated.
    function recordEvent(
        bytes32 resourceRef,
        bytes32 allocationRef,
        EventType eventType,
        bytes32 dataHash,
        uint256 previousEventId
    ) external onlyRecorder returns (uint256 id) {
        if (dataHash == bytes32(0)) revert EmptyHash();

        uint256 expectedPrev = latestEventByResource[resourceRef];
        if (previousEventId != expectedPrev) revert BrokenChain(expectedPrev, previousEventId);

        if (eventType == EventType.ResourceCreated) {
            if (resourceExists[resourceRef]) revert ResourceAlreadyCreated();
            resourceExists[resourceRef] = true;
        } else {
            if (!resourceExists[resourceRef]) revert UnknownResource();
            uint8 stage = allocationStage[allocationRef];
            if (uint8(eventType) != stage + 1) revert InvalidStage(stage, eventType);
            allocationStage[allocationRef] = uint8(eventType);
        }

        id = ++eventCount;
        events_[id] = ReliefEvent({
            id: id,
            resourceRef: resourceRef,
            allocationRef: allocationRef,
            eventType: eventType,
            dataHash: dataHash,
            previousEventId: previousEventId,
            timestamp: uint64(block.timestamp),
            recorder: msg.sender
        });
        latestEventByResource[resourceRef] = id;

        emit EventRecorded(id, resourceRef, allocationRef, eventType, dataHash, previousEventId, msg.sender);
    }

    function getReliefEvent(uint256 id) external view returns (ReliefEvent memory) {
        require(id > 0 && id <= eventCount, "event does not exist");
        return events_[id];
    }

    /// @notice True when the stored hash for `id` equals `dataHash`.
    function verify(uint256 id, bytes32 dataHash) external view returns (bool) {
        if (id == 0 || id > eventCount) return false;
        return events_[id].dataHash == dataHash;
    }
}
