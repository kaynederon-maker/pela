pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

contract Pela is AccessControl, Pausable {
    bytes32 public constant EDITOR_ROLE = keccak256("EDITOR_ROLE");
    bytes32 public constant VIEWER_ROLE = keccak256("VIEWER_ROLE");

    uint256 public constant MAX_NAME = 64;

    enum CareKind { Vaccination, Meal, Training, Checkup, Grooming, Other }

    struct Pet {
        address owner;
        string name;
        string breed;
        uint64 birthDate;
        uint64 createdAt;
        bool active;
    }

    struct CareLog {
        uint256 petId;
        address editor;
        CareKind kind;
        bytes32 noteHash;
        uint64 timestamp;
        uint64 updatedAt;
        address updatedBy;
        bool active;
    }

    uint256 public petCount;
    uint256 public logCount;
    uint256 public adminCount;

    mapping(uint256 => Pet) private _pets;
    mapping(uint256 => CareLog) private _logs;
    mapping(address => uint256[]) private _ownerPets;
    mapping(uint256 => uint256[]) private _petLogs;
    mapping(address => uint64) public editorEpoch;
    mapping(uint256 => mapping(address => uint64)) private _visas;

    event PetRegistered(uint256 indexed petId, address indexed owner, string name);
    event PetUpdated(uint256 indexed petId, address indexed by);
    event PetDeactivated(uint256 indexed petId, address indexed by);
    event EditorAssigned(uint256 indexed petId, address indexed editor, bool assigned, address indexed by);
    event CareLogAdded(uint256 indexed logId, uint256 indexed petId, address indexed editor, CareKind kind, bytes32 noteHash);
    event CareLogUpdated(uint256 indexed logId, address indexed by, bytes32 oldNoteHash, bytes32 newNoteHash);
    event CareLogDeleted(uint256 indexed logId, address indexed by);

    error PetNotFound(uint256 petId);
    error PetInactive(uint256 petId);
    error LogNotFound(uint256 logId);
    error NotPetOwnerOrAdmin();
    error NotAssignedEditor();
    error NotLogAuthorOrAdmin();
    error NotAnEditor(address account);
    error InvalidLength();
    error InvalidNoteHash();
    error InvalidBirthDate();
    error LastAdmin();

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    modifier petExists(uint256 petId) {
        if (petId == 0 || petId > petCount) revert PetNotFound(petId);
        _;
    }

    modifier petActive(uint256 petId) {
        if (petId == 0 || petId > petCount) revert PetNotFound(petId);
        if (!_pets[petId].active) revert PetInactive(petId);
        _;
    }

    modifier onlyPetOwnerOrAdmin(uint256 petId) {
        bool isOwner = _pets[petId].owner == msg.sender && hasRole(VIEWER_ROLE, msg.sender);
        if (!isOwner && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) revert NotPetOwnerOrAdmin();
        _;
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) { _pause(); }
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }

    function registerPet(string calldata name, string calldata breed, uint64 birthDate)
        external
        whenNotPaused
        onlyRole(VIEWER_ROLE)
        returns (uint256 petId)
    {
        _checkLen(name, MAX_NAME, true);
        _checkLen(breed, MAX_NAME, false);
        _checkBirthDate(birthDate);
        petId = ++petCount;
        _pets[petId] = Pet(msg.sender, name, breed, birthDate, uint64(block.timestamp), true);
        _ownerPets[msg.sender].push(petId);
        emit PetRegistered(petId, msg.sender, name);
    }

    function updatePet(uint256 petId, string calldata name, string calldata breed, uint64 birthDate)
        external
        whenNotPaused
        petActive(petId)
        onlyPetOwnerOrAdmin(petId)
    {
        _checkLen(name, MAX_NAME, true);
        _checkLen(breed, MAX_NAME, false);
        _checkBirthDate(birthDate);
        Pet storage p = _pets[petId];
        p.name = name;
        p.breed = breed;
        p.birthDate = birthDate;
        emit PetUpdated(petId, msg.sender);
    }

    function deactivatePet(uint256 petId)
        external
        whenNotPaused
        petActive(petId)
        onlyPetOwnerOrAdmin(petId)
    {
        _pets[petId].active = false;
        emit PetDeactivated(petId, msg.sender);
    }

    function setEditor(uint256 petId, address editor, bool assigned)
        external
        whenNotPaused
        petActive(petId)
        onlyPetOwnerOrAdmin(petId)
    {
        if (assigned && !hasRole(EDITOR_ROLE, editor)) revert NotAnEditor(editor);
        _visas[petId][editor] = assigned ? editorEpoch[editor] + 1 : 0;
        emit EditorAssigned(petId, editor, assigned, msg.sender);
    }

    function isAssigned(uint256 petId, address editor) public view returns (bool) {
        uint64 visa = _visas[petId][editor];
        return visa != 0 && visa == editorEpoch[editor] + 1;
    }

    function addCareLog(uint256 petId, CareKind kind, bytes32 noteHash)
        external
        whenNotPaused
        onlyRole(EDITOR_ROLE)
        petActive(petId)
        returns (uint256 logId)
    {
        if (!isAssigned(petId, msg.sender)) revert NotAssignedEditor();
        if (noteHash == bytes32(0)) revert InvalidNoteHash();
        logId = ++logCount;
        _logs[logId] = CareLog(petId, msg.sender, kind, noteHash, uint64(block.timestamp), 0, address(0), true);
        _petLogs[petId].push(logId);
        emit CareLogAdded(logId, petId, msg.sender, kind, noteHash);
    }

    function updateCareLog(uint256 logId, CareKind kind, bytes32 noteHash) external whenNotPaused {
        CareLog storage l = _activeLog(logId);
        _requireLogAuthority(l);
        if (noteHash == bytes32(0)) revert InvalidNoteHash();
        bytes32 oldNoteHash = l.noteHash;
        l.kind = kind;
        l.noteHash = noteHash;
        l.updatedAt = uint64(block.timestamp);
        l.updatedBy = msg.sender;
        emit CareLogUpdated(logId, msg.sender, oldNoteHash, noteHash);
    }

    function deleteCareLog(uint256 logId) external whenNotPaused {
        CareLog storage l = _activeLog(logId);
        _requireLogAuthority(l);
        l.active = false;
        l.updatedAt = uint64(block.timestamp);
        l.updatedBy = msg.sender;
        emit CareLogDeleted(logId, msg.sender);
    }

    function getPet(uint256 petId) external view petExists(petId) returns (Pet memory) {
        return _pets[petId];
    }

    function getCareLog(uint256 logId) external view returns (CareLog memory) {
        if (logId == 0 || logId > logCount) revert LogNotFound(logId);
        return _logs[logId];
    }

    function getPetsByOwner(address owner) external view returns (uint256[] memory) {
        return _ownerPets[owner];
    }

    function getPetLogIds(uint256 petId) external view petExists(petId) returns (uint256[] memory) {
        return _petLogs[petId];
    }

    function _activeLog(uint256 logId) private view returns (CareLog storage l) {
        if (logId == 0 || logId > logCount) revert LogNotFound(logId);
        l = _logs[logId];
        if (!l.active) revert LogNotFound(logId);
    }

    function _requireLogAuthority(CareLog storage l) private view {
        if (!_pets[l.petId].active) revert PetInactive(l.petId);
        if (hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) return;
        if (
            l.editor != msg.sender ||
            !hasRole(EDITOR_ROLE, msg.sender) ||
            !isAssigned(l.petId, msg.sender)
        ) revert NotLogAuthorOrAdmin();
    }

    function _checkLen(string calldata s, uint256 max, bool required) private pure {
        uint256 len = bytes(s).length;
        if (len > max || (required && len == 0)) revert InvalidLength();
    }

    function _checkBirthDate(uint64 birthDate) private view {
        if (birthDate > block.timestamp) revert InvalidBirthDate();
    }

    function _grantRole(bytes32 role, address account) internal override returns (bool granted) {
        granted = super._grantRole(role, account);
        if (granted && role == DEFAULT_ADMIN_ROLE) adminCount++;
    }

    function _revokeRole(bytes32 role, address account) internal override returns (bool revoked) {
        if (role == DEFAULT_ADMIN_ROLE && adminCount == 1 && hasRole(role, account)) revert LastAdmin();
        revoked = super._revokeRole(role, account);
        if (revoked && role == DEFAULT_ADMIN_ROLE) adminCount--;
        if (revoked && role == EDITOR_ROLE) editorEpoch[account]++;
    }
}
