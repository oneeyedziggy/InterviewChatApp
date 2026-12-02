use std::collections::{HashMap, HashSet, VecDeque};

use openmls::credentials::{BasicCredential, Credential, CredentialType, CredentialWithKey};
use openmls::extensions::{
    Extension, ExtensionType, Extensions, RequiredCapabilitiesExtension, UnknownExtension,
};
use openmls::framing::{MlsMessageBodyIn, MlsMessageIn, ProcessedMessageContent, Sender};
use openmls::group::{
    GroupId, MlsGroup, MlsGroupCreateConfig, MlsGroupJoinConfig, StagedCommit, StagedWelcome,
};
use openmls::key_packages::{KeyPackage, KeyPackageIn};
use openmls::messages::proposals::Proposal;
use openmls::prelude::{
    Capabilities, LeafNodeIndex, LeafNodeParameters, ProtocolVersion, SignatureScheme,
};
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::{OpenMlsRustCrypto, RustCrypto};
use openmls_traits::{types::Ciphersuite, OpenMlsProvider};
use serde::{Deserialize as SerdeDeserialize, Serialize};
use tls_codec::{Deserialize, Serialize as TlsSerialize};
use wasm_bindgen::prelude::*;

const CIPHERSUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_CHACHA20POLY1305_SHA256_Ed25519;
const MAX_IDENTITY_PART_BYTES: usize = 1024;
const MAX_GROUP_ID_BYTES: usize = 255;
const MAX_PAST_EPOCHS: usize = 5;
const PADDING_SIZE: usize = 256;
const ROOM_BINDING_EXTENSION: u16 = 0xff00;
const DM_PARTICIPANTS_EXTENSION: u16 = 0xff01;
const ROLES_EXTENSION: u16 = 0xff02;
const DM_EXTENSIONS: [ExtensionType; 3] = [
    ExtensionType::Unknown(ROOM_BINDING_EXTENSION),
    ExtensionType::Unknown(DM_PARTICIPANTS_EXTENSION),
    ExtensionType::Unknown(ROLES_EXTENSION),
];
// OpenMLS storage labels are ASCII, so this prefix cannot collide with them.
const STATE_PREFIX: &[u8] = b"\0chat-mls\0";
const SELF_KIND: &[u8] = b"self";
const ROSTER_KIND: &[u8] = b"roster";

fn app_key(kind: &[u8], id: &[u8]) -> Vec<u8> {
    [STATE_PREFIX, kind, b"\0", id].concat()
}

fn take_chunk(input: &mut &[u8]) -> Result<Vec<u8>, JsError> {
    if input.len() < 4 {
        return Err(JsError::new("Truncated state"));
    }
    let (length, rest) = input.split_at(4);
    let length = u32::from_be_bytes([length[0], length[1], length[2], length[3]]) as usize;
    if rest.len() < length {
        return Err(JsError::new("Truncated state"));
    }
    let (chunk, rest) = rest.split_at(length);
    *input = rest;
    Ok(chunk.to_vec())
}

fn validate_identity_parts(user_id: &str, device_id: &str) -> Result<(), JsError> {
    if user_id.trim().is_empty()
        || device_id.trim().is_empty()
        || user_id.len() > MAX_IDENTITY_PART_BYTES
        || device_id.len() > MAX_IDENTITY_PART_BYTES
    {
        return Err(JsError::new("Invalid user or device ID"));
    }
    Ok(())
}

fn credential_with_key(
    user_id: &str,
    device_id: &str,
    signer: &SignatureKeyPair,
) -> Result<CredentialWithKey, JsError> {
    let identity = serde_json::to_vec(&CredentialIdentity { device_id, user_id })?;
    Ok(CredentialWithKey {
        credential: BasicCredential::new(identity).into(),
        signature_key: signer.public().into(),
    })
}

#[derive(Serialize, SerdeDeserialize)]
struct SelfRecord {
    user_id: String,
    device_id: String,
    signature_key: Vec<u8>,
}

type StateEntry = (Vec<u8>, Option<Vec<u8>>);

/// Storage entries changed since the last confirmed save. A missing value
/// means the entry was deleted.
#[wasm_bindgen]
pub struct StateChanges {
    entries: Vec<StateEntry>,
}

#[wasm_bindgen]
impl StateChanges {
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn key(&self, index: usize) -> Result<Vec<u8>, JsError> {
        self.entries
            .get(index)
            .map(|(key, _)| key.clone())
            .ok_or_else(|| JsError::new("Change index out of range"))
    }

    pub fn value(&self, index: usize) -> Result<Option<Vec<u8>>, JsError> {
        self.entries
            .get(index)
            .map(|(_, value)| value.clone())
            .ok_or_else(|| JsError::new("Change index out of range"))
    }
}

#[derive(Serialize)]
struct CredentialIdentity<'a> {
    #[serde(rename = "deviceId")]
    device_id: &'a str,
    #[serde(rename = "userId")]
    user_id: &'a str,
}

#[derive(SerdeDeserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ParsedCredentialIdentity {
    user_id: String,
    device_id: String,
}

#[derive(Serialize, SerdeDeserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DmBinding {
    server_audience: String,
    room_id: String,
    participants: [String; 2],
}

#[derive(Serialize, SerdeDeserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RoomBinding {
    version: u8,
    server_audience: String,
    server_room_id: String,
    kind: String,
}

#[derive(Serialize, SerdeDeserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct DmParticipants {
    version: u8,
    participants: [String; 2],
}

#[derive(Serialize, SerdeDeserialize)]
#[serde(deny_unknown_fields)]
struct EmptyRoles {}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MemberView {
    leaf: u32,
    identity: String,
    signature_key: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct IdentityView {
    identity: String,
    signature_key: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CommitView {
    committer_leaf: u32,
    new_epoch: u64,
    added: Vec<IdentityView>,
    removed: Vec<MemberView>,
    updated: Vec<MemberView>,
    self_removed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WelcomeView {
    group_id: String,
    epoch: u64,
    own_leaf: u32,
    sender: MemberView,
    members: Vec<MemberView>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn identity_string(credential: &Credential) -> Result<String, JsError> {
    let basic = BasicCredential::try_from(credential.clone())?;
    Ok(String::from_utf8(basic.identity().to_vec())?)
}

fn member_view(
    leaf: LeafNodeIndex,
    credential: &Credential,
    signature_key: &[u8],
) -> Result<MemberView, JsError> {
    Ok(MemberView {
        leaf: leaf.u32(),
        identity: identity_string(credential)?,
        signature_key: hex(signature_key),
    })
}

fn create_config() -> MlsGroupCreateConfig {
    MlsGroupCreateConfig::builder()
        .ciphersuite(CIPHERSUITE)
        .max_past_epochs(MAX_PAST_EPOCHS)
        .padding_size(PADDING_SIZE)
        .use_ratchet_tree_extension(true)
        .build()
}

fn dm_capabilities() -> Capabilities {
    Capabilities::new(
        None,
        None,
        Some(&DM_EXTENSIONS),
        None,
        Some(&[CredentialType::Basic]),
    )
}

fn dm_binding(
    server_audience: &str,
    room_id: &str,
    first_user: &str,
    second_user: &str,
) -> Result<DmBinding, JsError> {
    for value in [server_audience, room_id, first_user, second_user] {
        if value.trim().is_empty() || value.len() > MAX_IDENTITY_PART_BYTES {
            return Err(JsError::new("Invalid DM binding"));
        }
    }
    if first_user == second_user {
        return Err(JsError::new("DM participants must be different"));
    }
    let mut participants = [first_user.to_owned(), second_user.to_owned()];
    participants.sort();
    Ok(DmBinding {
        server_audience: server_audience.into(),
        room_id: room_id.into(),
        participants,
    })
}

fn require_dm_member(identity: &str, binding: &DmBinding) -> Result<(String, String), JsError> {
    let member: ParsedCredentialIdentity = serde_json::from_str(identity)?;
    validate_identity_parts(&member.user_id, &member.device_id)?;
    if !binding.participants.contains(&member.user_id) {
        return Err(JsError::new("MLS member is not a DM participant"));
    }
    Ok((member.user_id, member.device_id))
}

fn require_dm_binding(
    extensions: &Extensions<openmls::group::GroupContext>,
    expected: &DmBinding,
) -> Result<(), JsError> {
    let required = extensions
        .required_capabilities()
        .ok_or_else(|| JsError::new("Missing DM binding capability"))?;
    if DM_EXTENSIONS
        .iter()
        .any(|extension| !required.extension_types().contains(extension))
    {
        return Err(JsError::new("Missing DM binding capability"));
    }
    let room = extensions
        .unknown(ROOM_BINDING_EXTENSION)
        .ok_or_else(|| JsError::new("Missing DM room binding"))?;
    let participants = extensions
        .unknown(DM_PARTICIPANTS_EXTENSION)
        .ok_or_else(|| JsError::new("Missing DM participants"))?;
    let roles = extensions
        .unknown(ROLES_EXTENSION)
        .ok_or_else(|| JsError::new("Missing roles extension"))?;
    let room: RoomBinding = serde_json::from_slice(&room.0)?;
    let participants: DmParticipants = serde_json::from_slice(&participants.0)?;
    let _: EmptyRoles = serde_json::from_slice(&roles.0)?;
    if room
        != (RoomBinding {
            version: 1,
            server_audience: expected.server_audience.clone(),
            server_room_id: expected.room_id.clone(),
            kind: "dm".into(),
        })
        || participants
            != (DmParticipants {
                version: 1,
                participants: expected.participants.clone(),
            })
    {
        return Err(JsError::new("DM binding does not match this room"));
    }
    Ok(())
}

fn bound_dm_group(
    extensions: &Extensions<openmls::group::GroupContext>,
) -> Result<Option<DmBinding>, JsError> {
    let Some(extension) = extensions.unknown(ROOM_BINDING_EXTENSION) else {
        if extensions.unknown(DM_PARTICIPANTS_EXTENSION).is_some()
            || extensions.unknown(ROLES_EXTENSION).is_some()
        {
            return Err(JsError::new("Missing DM room binding"));
        }
        return Ok(None);
    };
    let room: RoomBinding = serde_json::from_slice(&extension.0)?;
    let participants = extensions
        .unknown(DM_PARTICIPANTS_EXTENSION)
        .ok_or_else(|| JsError::new("Missing DM participants"))?;
    let participants: DmParticipants = serde_json::from_slice(&participants.0)?;
    let canonical = dm_binding(
        &room.server_audience,
        &room.server_room_id,
        &participants.participants[0],
        &participants.participants[1],
    )?;
    require_dm_binding(extensions, &canonical)?;
    Ok(Some(canonical))
}

fn validate_dm_group_id(group_id: &[u8]) -> Result<(), JsError> {
    if group_id.len() != 32 {
        return Err(JsError::new("DM group ID must be 32 bytes"));
    }
    Ok(())
}

fn join_config() -> MlsGroupJoinConfig {
    MlsGroupJoinConfig::builder()
        .max_past_epochs(MAX_PAST_EPOCHS)
        .padding_size(PADDING_SIZE)
        .use_ratchet_tree_extension(true)
        .build()
}

fn validate_group_id(group_id: &[u8]) -> Result<(), JsError> {
    if group_id.is_empty() || group_id.len() > MAX_GROUP_ID_BYTES {
        return Err(JsError::new("Invalid group ID"));
    }
    Ok(())
}

fn parse_message(bytes: &[u8]) -> Result<MlsMessageIn, JsError> {
    let mut remaining = bytes;
    let message = MlsMessageIn::tls_deserialize(&mut remaining)?;
    if !remaining.is_empty() {
        return Err(JsError::new("Trailing bytes after MLS message"));
    }
    Ok(message)
}

fn validate_key_package(package_in: KeyPackageIn) -> Result<KeyPackage, JsError> {
    let package = package_in.validate(&RustCrypto::default(), ProtocolVersion::Mls10)?;
    if package.ciphersuite() != CIPHERSUITE {
        return Err(JsError::new("Unsupported KeyPackage ciphersuite"));
    }
    Ok(package)
}

/// A device's MLS state. Pending commit and Welcome decisions are in memory
/// only; everything else is exported through `take_changes`.
#[wasm_bindgen]
pub struct MlsIdentity {
    provider: OpenMlsRustCrypto,
    signer: SignatureKeyPair,
    credential: CredentialWithKey,
    groups: Groups,
    staged_commits: StagedCommits,
    staged_welcomes: HashMap<Vec<u8>, StagedWelcome>,
    rosters: HashMap<Vec<u8>, VecDeque<EpochRoster>>,
    persisted: HashMap<Vec<u8>, Vec<u8>>,
    unconfirmed: Option<Vec<StateEntry>>,
}

#[derive(Serialize, SerdeDeserialize)]
struct RosterMember {
    identity: String,
    signature_key: Vec<u8>,
}

/// Members as of one epoch, so a message is attributed using the sender's
/// key from the epoch it was sent in rather than the current leaf occupant.
#[derive(Serialize, SerdeDeserialize)]
struct EpochRoster {
    epoch: u64,
    members: HashMap<u32, RosterMember>,
}

fn roster_for(group: &MlsGroup) -> Result<EpochRoster, JsError> {
    let mut members = HashMap::new();
    for member in group.members() {
        members.insert(
            member.index.u32(),
            RosterMember {
                identity: identity_string(&member.credential)?,
                signature_key: member.signature_key,
            },
        );
    }
    Ok(EpochRoster {
        epoch: group.epoch().as_u64(),
        members,
    })
}

fn roster_member<'a>(
    rosters: &'a HashMap<Vec<u8>, VecDeque<EpochRoster>>,
    group_id: &[u8],
    epoch: u64,
    leaf: LeafNodeIndex,
    identity: &str,
) -> Result<&'a RosterMember, JsError> {
    let member = rosters
        .get(group_id)
        .and_then(|epochs| epochs.iter().find(|roster| roster.epoch == epoch))
        .and_then(|roster| roster.members.get(&leaf.u32()))
        .ok_or_else(|| JsError::new("Sender is not in the roster for its epoch"))?;
    if member.identity != identity {
        return Err(JsError::new(
            "Sender identity does not match its epoch roster",
        ));
    }
    Ok(member)
}

#[wasm_bindgen]
pub struct CommitOutput {
    commit: Vec<u8>,
    welcome: Option<Vec<u8>>,
}

#[wasm_bindgen]
impl CommitOutput {
    #[wasm_bindgen(getter)]
    pub fn commit(&self) -> Vec<u8> {
        self.commit.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn welcome(&self) -> Option<Vec<u8>> {
        self.welcome.clone()
    }
}

#[wasm_bindgen]
pub struct ProcessedOutput {
    kind: String,
    sender_leaf: Option<u32>,
    identity: Option<String>,
    signature_key: Option<Vec<u8>>,
    epoch: u64,
    aad: Vec<u8>,
    plaintext: Option<Vec<u8>>,
    commit: Option<String>,
}

#[wasm_bindgen]
impl ProcessedOutput {
    /// "application", "commit" (awaiting accept/reject) or "own" (own message echoed back).
    #[wasm_bindgen(getter)]
    pub fn kind(&self) -> String {
        self.kind.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn sender_leaf(&self) -> Option<u32> {
        self.sender_leaf
    }

    #[wasm_bindgen(getter)]
    pub fn identity(&self) -> Option<String> {
        self.identity.clone()
    }

    /// The sender's signature key in the message's epoch.
    #[wasm_bindgen(getter)]
    pub fn signature_key(&self) -> Option<Vec<u8>> {
        self.signature_key.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    #[wasm_bindgen(getter)]
    pub fn aad(&self) -> Vec<u8> {
        self.aad.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn plaintext(&self) -> Option<Vec<u8>> {
        self.plaintext.clone()
    }

    /// JSON commit summary for "commit" results.
    #[wasm_bindgen(getter)]
    pub fn commit(&self) -> Option<String> {
        self.commit.clone()
    }
}

type Groups = HashMap<Vec<u8>, MlsGroup>;
type StagedCommits = HashMap<Vec<u8>, StagedCommit>;

fn group_entry<'a>(
    groups: &'a mut Groups,
    staged_commits: &StagedCommits,
    group_id: &[u8],
) -> Result<&'a mut MlsGroup, JsError> {
    if staged_commits.contains_key(group_id) {
        return Err(JsError::new("Commit decision pending"));
    }
    groups
        .get_mut(group_id)
        .ok_or_else(|| JsError::new("Unknown group"))
}

fn record_epoch(
    rosters: &mut HashMap<Vec<u8>, VecDeque<EpochRoster>>,
    group_id: &[u8],
    group: &MlsGroup,
) -> Result<(), JsError> {
    let roster = roster_for(group)?;
    let epochs = rosters.entry(group_id.to_vec()).or_default();
    epochs.retain(|existing| existing.epoch != roster.epoch);
    epochs.push_back(roster);
    while epochs.len() > MAX_PAST_EPOCHS + 1 {
        epochs.pop_front();
    }
    Ok(())
}

fn group_for_new_commit<'a>(
    groups: &'a mut Groups,
    staged_commits: &StagedCommits,
    group_id: &[u8],
) -> Result<&'a mut MlsGroup, JsError> {
    let group = group_entry(groups, staged_commits, group_id)?;
    if group.pending_commit().is_some() {
        return Err(JsError::new("Own commit awaiting acknowledgement"));
    }
    group.set_aad(Vec::new());
    Ok(group)
}

impl MlsIdentity {
    fn ensure_writable(&self) -> Result<(), JsError> {
        if self.unconfirmed.is_some() {
            return Err(JsError::new("State changes not yet saved"));
        }
        Ok(())
    }

    fn sync_rosters(&self) -> Result<(), JsError> {
        let mut values = self
            .provider
            .storage()
            .values
            .write()
            .map_err(|_| JsError::new("State lock poisoned"))?;
        let prefix = app_key(ROSTER_KIND, b"");
        values.retain(|key, _| !key.starts_with(&prefix));
        for (group_id, epochs) in &self.rosters {
            values.insert(app_key(ROSTER_KIND, group_id), serde_json::to_vec(epochs)?);
        }
        Ok(())
    }

    fn commit_output(
        commit: impl TlsSerialize,
        welcome: Option<impl TlsSerialize>,
    ) -> Result<CommitOutput, JsError> {
        Ok(CommitOutput {
            commit: commit.tls_serialize_detached()?,
            welcome: welcome
                .map(|message| message.tls_serialize_detached())
                .transpose()?,
        })
    }

    fn stage_welcome_inner(
        &mut self,
        bytes: &[u8],
        expected: Option<(&[u8], &DmBinding)>,
    ) -> Result<String, JsError> {
        self.ensure_writable()?;
        let MlsMessageBodyIn::Welcome(welcome) = parse_message(bytes)?.extract() else {
            return Err(JsError::new("Not a Welcome message"));
        };
        let staged =
            StagedWelcome::new_from_welcome(&self.provider, &join_config(), welcome, None)?;
        let context = staged.group_context();
        let group_id = context.group_id().to_vec();
        validate_group_id(&group_id)?;
        if self.groups.contains_key(&group_id) || self.staged_welcomes.contains_key(&group_id) {
            return Err(JsError::new("Group already exists"));
        }
        if context.ciphersuite() != CIPHERSUITE {
            return Err(JsError::new("Unsupported group ciphersuite"));
        }
        if let Some((expected_id, binding)) = expected {
            if group_id != expected_id {
                return Err(JsError::new("Welcome is for a different group"));
            }
            require_dm_binding(context.extensions(), binding)?;
        }
        let sender_leaf = staged.welcome_sender()?;
        let sender = member_view(
            staged.welcome_sender_index(),
            sender_leaf.credential(),
            sender_leaf.signature_key().as_slice(),
        )?;
        let members = staged
            .members()
            .map(|member| member_view(member.index, &member.credential, &member.signature_key))
            .collect::<Result<Vec<_>, _>>()?;
        if let Some((_, binding)) = expected {
            require_dm_member(&sender.identity, binding)?;
            let mut identities = HashSet::new();
            for member in &members {
                if !identities.insert(require_dm_member(&member.identity, binding)?) {
                    return Err(JsError::new("Duplicate DM device identity"));
                }
            }
        }
        let view = WelcomeView {
            group_id: hex(&group_id),
            epoch: context.epoch().as_u64(),
            own_leaf: staged.own_leaf_index().u32(),
            sender,
            members,
        };
        self.staged_welcomes.insert(group_id, staged);
        Ok(serde_json::to_string(&view)?)
    }

    fn summarize_commit(
        group: &MlsGroup,
        committer: LeafNodeIndex,
        staged: &StagedCommit,
    ) -> Result<CommitView, JsError> {
        for queued in staged.queued_proposals() {
            match queued.proposal() {
                Proposal::Add(_) | Proposal::Remove(_) | Proposal::Update(_) => {}
                _ => return Err(JsError::new("Commit contains an unsupported proposal")),
            }
        }

        let current_identity = |leaf: LeafNodeIndex| -> Result<String, JsError> {
            let member = group
                .member_at(leaf)
                .ok_or_else(|| JsError::new("Commit references an unknown member"))?;
            identity_string(&member.credential)
        };

        let mut removed = Vec::new();
        let mut removed_leaves = HashSet::new();
        for proposal in staged.remove_proposals() {
            let leaf = proposal.remove_proposal().removed();
            let member = group
                .member_at(leaf)
                .ok_or_else(|| JsError::new("Commit removes an unknown member"))?;
            removed_leaves.insert(leaf.u32());
            removed.push(member_view(
                leaf,
                &member.credential,
                &member.signature_key,
            )?);
        }

        let mut updated = Vec::new();
        for proposal in staged.update_proposals() {
            let Sender::Member(leaf) = proposal.sender() else {
                return Err(JsError::new("Update proposal from a non-member"));
            };
            let leaf_node = proposal.update_proposal().leaf_node();
            let view = member_view(
                *leaf,
                leaf_node.credential(),
                leaf_node.signature_key().as_slice(),
            )?;
            if view.identity != current_identity(*leaf)? {
                return Err(JsError::new("Commit changes a member identity"));
            }
            updated.push(view);
        }
        if let Some(leaf_node) = staged.update_path_leaf_node() {
            let view = member_view(
                committer,
                leaf_node.credential(),
                leaf_node.signature_key().as_slice(),
            )?;
            if view.identity != current_identity(committer)? {
                return Err(JsError::new("Commit changes the committer identity"));
            }
            updated.push(view);
        }

        let mut remaining = HashSet::new();
        for member in group.members() {
            if !removed_leaves.contains(&member.index.u32()) {
                remaining.insert(identity_string(&member.credential)?);
            }
        }
        let mut added = Vec::new();
        for proposal in staged.add_proposals() {
            let leaf_node = proposal.add_proposal().key_package().leaf_node();
            let identity = identity_string(leaf_node.credential())?;
            if !remaining.insert(identity.clone()) {
                return Err(JsError::new("Commit adds a duplicate member identity"));
            }
            added.push(IdentityView {
                identity,
                signature_key: hex(leaf_node.signature_key().as_slice()),
            });
        }

        Ok(CommitView {
            committer_leaf: committer.u32(),
            new_epoch: staged.epoch().as_u64(),
            added,
            removed,
            updated,
            self_removed: staged.self_removed(),
        })
    }
}

#[wasm_bindgen]
impl MlsIdentity {
    #[wasm_bindgen(constructor)]
    pub fn new(user_id: &str, device_id: &str) -> Result<MlsIdentity, JsError> {
        validate_identity_parts(user_id, device_id)?;

        let provider = OpenMlsRustCrypto::default();
        let signer = SignatureKeyPair::new(SignatureScheme::ED25519)?;
        signer.store(provider.storage())?;
        let record = SelfRecord {
            user_id: user_id.into(),
            device_id: device_id.into(),
            signature_key: signer.public().to_vec(),
        };
        provider
            .storage()
            .values
            .write()
            .map_err(|_| JsError::new("State lock poisoned"))?
            .insert(app_key(SELF_KIND, b""), serde_json::to_vec(&record)?);
        let credential = credential_with_key(user_id, device_id, &signer)?;
        Ok(Self {
            provider,
            signer,
            credential,
            groups: HashMap::new(),
            staged_commits: HashMap::new(),
            staged_welcomes: HashMap::new(),
            rosters: HashMap::new(),
            persisted: HashMap::new(),
            unconfirmed: None,
        })
    }

    /// Rebuilds an identity from saved entries, each encoded as a 4-byte
    /// big-endian key length, the key, a 4-byte value length and the value.
    pub fn restore(state: &[u8]) -> Result<MlsIdentity, JsError> {
        let mut entries = HashMap::new();
        let mut rest = state;
        while !rest.is_empty() {
            let key = take_chunk(&mut rest)?;
            let value = take_chunk(&mut rest)?;
            if entries.insert(key, value).is_some() {
                return Err(JsError::new("Duplicate state entry"));
            }
        }
        let record: SelfRecord = serde_json::from_slice(
            entries
                .get(&app_key(SELF_KIND, b""))
                .ok_or_else(|| JsError::new("Missing identity record"))?,
        )?;
        validate_identity_parts(&record.user_id, &record.device_id)?;

        let provider = OpenMlsRustCrypto::default();
        *provider
            .storage()
            .values
            .write()
            .map_err(|_| JsError::new("State lock poisoned"))? = entries.clone();
        let signer = SignatureKeyPair::read(
            provider.storage(),
            &record.signature_key,
            SignatureScheme::ED25519,
        )
        .ok_or_else(|| JsError::new("Missing signature key"))?;
        let credential = credential_with_key(&record.user_id, &record.device_id, &signer)?;

        let roster_prefix = app_key(ROSTER_KIND, b"");
        let mut groups = HashMap::new();
        let mut rosters = HashMap::new();
        for (key, value) in &entries {
            let Some(group_id) = key.strip_prefix(roster_prefix.as_slice()) else {
                continue;
            };
            validate_group_id(group_id)?;
            let epochs: VecDeque<EpochRoster> = serde_json::from_slice(value)?;
            let group = MlsGroup::load(provider.storage(), &GroupId::from_slice(group_id))?
                .ok_or_else(|| JsError::new("Missing group state"))?;
            if epochs.back().map(|roster| roster.epoch) != Some(group.epoch().as_u64()) {
                return Err(JsError::new("Roster does not match group epoch"));
            }
            groups.insert(group_id.to_vec(), group);
            rosters.insert(group_id.to_vec(), epochs);
        }

        Ok(Self {
            provider,
            signer,
            credential,
            groups,
            staged_commits: HashMap::new(),
            staged_welcomes: HashMap::new(),
            rosters,
            persisted: entries,
            unconfirmed: None,
        })
    }

    /// Returns entries changed since the last confirmed save. Save them
    /// atomically, then call `confirm_changes`, before sending any output or
    /// running another operation. If saving fails, discard this instance and
    /// restore from storage.
    pub fn take_changes(&mut self) -> Result<StateChanges, JsError> {
        self.ensure_writable()?;
        if !self.staged_commits.is_empty() || !self.staged_welcomes.is_empty() {
            return Err(JsError::new("Commit decision pending"));
        }
        self.sync_rosters()?;
        let values = self
            .provider
            .storage()
            .values
            .read()
            .map_err(|_| JsError::new("State lock poisoned"))?;
        let mut entries: Vec<StateEntry> = values
            .iter()
            .filter(|(key, value)| self.persisted.get(*key) != Some(*value))
            .map(|(key, value)| (key.clone(), Some(value.clone())))
            .collect();
        entries.extend(
            self.persisted
                .keys()
                .filter(|key| !values.contains_key(*key))
                .map(|key| (key.clone(), None)),
        );
        drop(values);
        entries.sort();
        self.unconfirmed = Some(entries.clone());
        Ok(StateChanges { entries })
    }

    pub fn confirm_changes(&mut self) -> Result<(), JsError> {
        let entries = self
            .unconfirmed
            .take()
            .ok_or_else(|| JsError::new("No changes to confirm"))?;
        for (key, value) in entries {
            match value {
                Some(value) => self.persisted.insert(key, value),
                None => self.persisted.remove(&key),
            };
        }
        Ok(())
    }

    pub fn signature_public_key(&self) -> Vec<u8> {
        self.signer.public().to_vec()
    }

    pub fn create_key_package(&self) -> Result<Vec<u8>, JsError> {
        self.ensure_writable()?;
        let bundle = KeyPackage::builder()
            .leaf_node_capabilities(dm_capabilities())
            .build(
                CIPHERSUITE,
                &self.provider,
                &self.signer,
                self.credential.clone(),
            )?;
        Ok(bundle.key_package().tls_serialize_detached()?)
    }

    /// Creates a DM group bound to the authoritative room and server audience.
    pub fn create_dm_group(
        &mut self,
        group_id: &[u8],
        server_audience: &str,
        room_id: &str,
        first_user: &str,
        second_user: &str,
    ) -> Result<(), JsError> {
        self.ensure_writable()?;
        validate_dm_group_id(group_id)?;
        if self.groups.contains_key(group_id) || self.staged_welcomes.contains_key(group_id) {
            return Err(JsError::new("Group already exists"));
        }
        let binding = dm_binding(server_audience, room_id, first_user, second_user)?;
        require_dm_member(&identity_string(&self.credential.credential)?, &binding)?;
        let extensions = Extensions::try_from(vec![
            Extension::RequiredCapabilities(RequiredCapabilitiesExtension::new(
                &DM_EXTENSIONS,
                &[],
                &[CredentialType::Basic],
            )),
            Extension::Unknown(
                ROOM_BINDING_EXTENSION,
                UnknownExtension(serde_json::to_vec(&RoomBinding {
                    version: 1,
                    server_audience: binding.server_audience.clone(),
                    server_room_id: binding.room_id.clone(),
                    kind: "dm".into(),
                })?),
            ),
            Extension::Unknown(
                DM_PARTICIPANTS_EXTENSION,
                UnknownExtension(serde_json::to_vec(&DmParticipants {
                    version: 1,
                    participants: binding.participants.clone(),
                })?),
            ),
            Extension::Unknown(
                ROLES_EXTENSION,
                UnknownExtension(serde_json::to_vec(&EmptyRoles {})?),
            ),
        ])?;
        let config = MlsGroupCreateConfig::builder()
            .ciphersuite(CIPHERSUITE)
            .use_ratchet_tree_extension(true)
            .max_past_epochs(MAX_PAST_EPOCHS)
            .padding_size(PADDING_SIZE)
            .capabilities(dm_capabilities())
            .with_group_context_extensions(extensions)
            .build();
        let group = MlsGroup::new_with_group_id(
            &self.provider,
            &self.signer,
            &config,
            GroupId::from_slice(group_id),
            self.credential.clone(),
        )?;
        record_epoch(&mut self.rosters, group_id, &group)?;
        self.groups.insert(group_id.to_vec(), group);
        Ok(())
    }

    pub fn create_group(&mut self, group_id: &[u8]) -> Result<(), JsError> {
        self.ensure_writable()?;
        validate_group_id(group_id)?;
        if self.groups.contains_key(group_id) || self.staged_welcomes.contains_key(group_id) {
            return Err(JsError::new("Group already exists"));
        }
        let group = MlsGroup::new_with_group_id(
            &self.provider,
            &self.signer,
            &create_config(),
            GroupId::from_slice(group_id),
            self.credential.clone(),
        )?;
        record_epoch(&mut self.rosters, group_id, &group)?;
        self.groups.insert(group_id.to_vec(), group);
        Ok(())
    }

    /// `key_packages` is one or more TLS-encoded KeyPackages, concatenated.
    pub fn add_members(
        &mut self,
        group_id: &[u8],
        key_packages: &[u8],
    ) -> Result<CommitOutput, JsError> {
        self.ensure_writable()?;
        let mut remaining = key_packages;
        let mut packages = Vec::new();
        while !remaining.is_empty() {
            packages.push(validate_key_package(KeyPackageIn::tls_deserialize(
                &mut remaining,
            )?)?);
        }
        if packages.is_empty() {
            return Err(JsError::new("No KeyPackages supplied"));
        }

        let group = group_for_new_commit(&mut self.groups, &self.staged_commits, group_id)?;
        let binding = bound_dm_group(group.extensions())?;
        let mut identities = HashSet::new();
        let mut dm_devices = HashSet::new();
        for member in group.members() {
            let identity = identity_string(&member.credential)?;
            if let Some(binding) = &binding {
                if !dm_devices.insert(require_dm_member(&identity, binding)?) {
                    return Err(JsError::new("Duplicate DM device identity"));
                }
            }
            identities.insert(identity);
        }
        for package in &packages {
            let identity = identity_string(package.leaf_node().credential())?;
            if let Some(binding) = &binding {
                if !dm_devices.insert(require_dm_member(&identity, binding)?) {
                    return Err(JsError::new("Duplicate DM device identity"));
                }
            }
            if !identities.insert(identity) {
                return Err(JsError::new("Duplicate member identity"));
            }
        }

        let (commit, welcome, _) = group.add_members(&self.provider, &self.signer, &packages)?;
        Self::commit_output(commit, Some(welcome))
    }

    pub fn remove_members(
        &mut self,
        group_id: &[u8],
        leaves: &[u32],
    ) -> Result<CommitOutput, JsError> {
        self.ensure_writable()?;
        let group = group_for_new_commit(&mut self.groups, &self.staged_commits, group_id)?;
        let mut indices = Vec::new();
        for leaf in leaves {
            let index = LeafNodeIndex::new(*leaf);
            if group.member_at(index).is_none() {
                return Err(JsError::new("Unknown member leaf"));
            }
            indices.push(index);
        }
        let (commit, welcome, _) = group.remove_members(&self.provider, &self.signer, &indices)?;
        Self::commit_output(commit, welcome)
    }

    pub fn self_update(&mut self, group_id: &[u8]) -> Result<CommitOutput, JsError> {
        self.ensure_writable()?;
        let group = group_for_new_commit(&mut self.groups, &self.staged_commits, group_id)?;
        let bundle =
            group.self_update(&self.provider, &self.signer, LeafNodeParameters::default())?;
        let (commit, welcome, _) = bundle.into_messages();
        Self::commit_output(commit, welcome)
    }

    /// Call only after the server has accepted this device's commit.
    pub fn merge_pending_commit(&mut self, group_id: &[u8]) -> Result<(), JsError> {
        self.ensure_writable()?;
        let group = group_entry(&mut self.groups, &self.staged_commits, group_id)?;
        if group.pending_commit().is_none() {
            return Err(JsError::new("No pending commit"));
        }
        group.merge_pending_commit(&self.provider)?;
        record_epoch(&mut self.rosters, group_id, group)
    }

    pub fn clear_pending_commit(&mut self, group_id: &[u8]) -> Result<(), JsError> {
        self.ensure_writable()?;
        let group = group_entry(&mut self.groups, &self.staged_commits, group_id)?;
        group.clear_pending_commit(self.provider.storage())?;
        Ok(())
    }

    pub fn encrypt(
        &mut self,
        group_id: &[u8],
        plaintext: &[u8],
        aad: &[u8],
    ) -> Result<Vec<u8>, JsError> {
        self.ensure_writable()?;
        let group = group_entry(&mut self.groups, &self.staged_commits, group_id)?;
        if group.pending_commit().is_some() {
            return Err(JsError::new("Own commit awaiting acknowledgement"));
        }
        group.set_aad(aad.to_vec());
        let message = group.create_message(&self.provider, &self.signer, plaintext)?;
        Ok(message.tls_serialize_detached()?)
    }

    /// Decrypts and verifies an incoming message. Commits are staged, not merged:
    /// call `accept_staged_commit` or `reject_staged_commit` afterwards.
    pub fn process(&mut self, group_id: &[u8], bytes: &[u8]) -> Result<ProcessedOutput, JsError> {
        self.ensure_writable()?;
        let message = parse_message(bytes)?.try_into_protocol_message()?;
        if message.group_id().as_slice() != group_id {
            return Err(JsError::new("Message is for a different group"));
        }
        let group = group_entry(&mut self.groups, &self.staged_commits, group_id)?;
        let processed = group.process_message(&self.provider, message)?;
        let sender = processed.sender().clone();
        let epoch = processed.epoch().as_u64();
        let aad = processed.aad().to_vec();
        let identity = identity_string(processed.credential())?;

        match processed.into_content() {
            ProcessedMessageContent::ApplicationMessage(application) => {
                let Sender::Member(leaf) = sender else {
                    return Err(JsError::new("Application message from a non-member"));
                };
                let member = roster_member(&self.rosters, group_id, epoch, leaf, &identity)?;
                Ok(ProcessedOutput {
                    kind: "application".into(),
                    sender_leaf: Some(leaf.u32()),
                    identity: Some(identity),
                    signature_key: Some(member.signature_key.clone()),
                    epoch,
                    aad,
                    plaintext: Some(application.into_bytes()),
                    commit: None,
                })
            }
            ProcessedMessageContent::StagedCommitMessage(staged) => {
                let Sender::Member(committer) = sender else {
                    return Err(JsError::new("Commit from a non-member"));
                };
                let member = roster_member(&self.rosters, group_id, epoch, committer, &identity)?;
                let signature_key = member.signature_key.clone();
                let summary = Self::summarize_commit(group, committer, &staged)?;
                if let Some(binding) = bound_dm_group(group.extensions())? {
                    require_dm_binding(staged.group_context().extensions(), &binding)?;
                    let mut dm_devices = HashSet::new();
                    for member in group.members() {
                        if !summary
                            .removed
                            .iter()
                            .any(|removed| removed.leaf == member.index.u32())
                            && !dm_devices.insert(require_dm_member(
                                &identity_string(&member.credential)?,
                                &binding,
                            )?)
                        {
                            return Err(JsError::new("Duplicate DM device identity"));
                        }
                    }
                    for member in &summary.added {
                        if !dm_devices.insert(require_dm_member(&member.identity, &binding)?) {
                            return Err(JsError::new("Duplicate DM device identity"));
                        }
                    }
                }
                self.staged_commits.insert(group_id.to_vec(), *staged);
                Ok(ProcessedOutput {
                    kind: "commit".into(),
                    sender_leaf: Some(committer.u32()),
                    identity: Some(identity),
                    signature_key: Some(signature_key),
                    epoch,
                    aad,
                    plaintext: None,
                    commit: Some(serde_json::to_string(&summary)?),
                })
            }
            ProcessedMessageContent::OwnPrivateMessage
            | ProcessedMessageContent::OwnPendingCommit => Ok(ProcessedOutput {
                kind: "own".into(),
                sender_leaf: None,
                identity: None,
                signature_key: None,
                epoch,
                aad,
                plaintext: None,
                commit: None,
            }),
            ProcessedMessageContent::ProposalMessage(_)
            | ProcessedMessageContent::ExternalJoinProposalMessage(_) => {
                Err(JsError::new("Standalone proposals are not accepted"))
            }
        }
    }

    pub fn accept_staged_commit(&mut self, group_id: &[u8]) -> Result<(), JsError> {
        self.ensure_writable()?;
        let staged = self
            .staged_commits
            .remove(group_id)
            .ok_or_else(|| JsError::new("No staged commit"))?;
        let group = self
            .groups
            .get_mut(group_id)
            .ok_or_else(|| JsError::new("Unknown group"))?;
        group.merge_staged_commit(&self.provider, staged)?;
        if group.is_active() {
            record_epoch(&mut self.rosters, group_id, group)
        } else {
            group.delete(self.provider.storage())?;
            self.groups.remove(group_id);
            self.rosters.remove(group_id);
            Ok(())
        }
    }

    /// Discards the staged commit. The group stays in its current epoch and
    /// cannot read later epochs until the conflict is resolved.
    pub fn reject_staged_commit(&mut self, group_id: &[u8]) -> Result<(), JsError> {
        self.ensure_writable()?;
        self.staged_commits
            .remove(group_id)
            .map(|_| ())
            .ok_or_else(|| JsError::new("No staged commit"))
    }

    /// Validates a Welcome and returns JSON describing the group. This
    /// consumes the matching KeyPackage keys even if the Welcome is rejected.
    pub fn stage_welcome(&mut self, bytes: &[u8]) -> Result<String, JsError> {
        self.stage_welcome_inner(bytes, None)
    }

    /// Verifies the authenticated DM binding and all user IDs before staging.
    /// Manifest and signature-key trust checks remain the caller's responsibility.
    pub fn stage_dm_welcome(
        &mut self,
        bytes: &[u8],
        group_id: &[u8],
        server_audience: &str,
        room_id: &str,
        first_user: &str,
        second_user: &str,
    ) -> Result<String, JsError> {
        validate_dm_group_id(group_id)?;
        let binding = dm_binding(server_audience, room_id, first_user, second_user)?;
        self.stage_welcome_inner(bytes, Some((group_id, &binding)))
    }

    /// Confirms a loaded group's authenticated binding against trusted room data.
    pub fn verify_dm_group(
        &self,
        group_id: &[u8],
        server_audience: &str,
        room_id: &str,
        first_user: &str,
        second_user: &str,
    ) -> Result<(), JsError> {
        validate_dm_group_id(group_id)?;
        let binding = dm_binding(server_audience, room_id, first_user, second_user)?;
        let group = self
            .groups
            .get(group_id)
            .ok_or_else(|| JsError::new("Unknown group"))?;
        require_dm_binding(group.extensions(), &binding)?;
        let mut identities = HashSet::new();
        for member in group.members() {
            if !identities.insert(require_dm_member(
                &identity_string(&member.credential)?,
                &binding,
            )?) {
                return Err(JsError::new("Duplicate DM device identity"));
            }
        }
        Ok(())
    }

    pub fn accept_welcome(&mut self, group_id: &[u8]) -> Result<(), JsError> {
        self.ensure_writable()?;
        let staged = self
            .staged_welcomes
            .remove(group_id)
            .ok_or_else(|| JsError::new("No staged Welcome"))?;
        let group = staged.into_group(&self.provider)?;
        record_epoch(&mut self.rosters, group_id, &group)?;
        self.groups.insert(group_id.to_vec(), group);
        Ok(())
    }

    pub fn reject_welcome(&mut self, group_id: &[u8]) -> Result<(), JsError> {
        self.ensure_writable()?;
        self.staged_welcomes
            .remove(group_id)
            .map(|_| ())
            .ok_or_else(|| JsError::new("No staged Welcome"))
    }

    pub fn has_group(&self, group_id: &[u8]) -> bool {
        self.groups.contains_key(group_id)
    }

    pub fn group_epoch(&self, group_id: &[u8]) -> Result<u64, JsError> {
        self.groups
            .get(group_id)
            .map(|group| group.epoch().as_u64())
            .ok_or_else(|| JsError::new("Unknown group"))
    }

    pub fn own_leaf(&self, group_id: &[u8]) -> Result<u32, JsError> {
        self.groups
            .get(group_id)
            .map(|group| group.own_leaf_index().u32())
            .ok_or_else(|| JsError::new("Unknown group"))
    }

    /// JSON array of the current members.
    pub fn members(&self, group_id: &[u8]) -> Result<String, JsError> {
        let group = self
            .groups
            .get(group_id)
            .ok_or_else(|| JsError::new("Unknown group"))?;
        let members = group
            .members()
            .map(|member| member_view(member.index, &member.credential, &member.signature_key))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(serde_json::to_string(&members)?)
    }

    /// JSON array of the members authenticated for a retained epoch.
    pub fn members_at_epoch(&self, group_id: &[u8], epoch: u64) -> Result<String, JsError> {
        let roster = self
            .rosters
            .get(group_id)
            .and_then(|epochs| epochs.iter().find(|roster| roster.epoch == epoch))
            .ok_or_else(|| JsError::new("Roster for this epoch is unavailable"))?;
        let mut members = roster
            .members
            .iter()
            .map(|(leaf, member)| MemberView {
                leaf: *leaf,
                identity: member.identity.clone(),
                signature_key: hex(&member.signature_key),
            })
            .collect::<Vec<_>>();
        members.sort_by_key(|member| member.leaf);
        Ok(serde_json::to_string(&members)?)
    }
}

#[wasm_bindgen]
pub struct KeyPackageInfo {
    credential: Vec<u8>,
    signature_public_key: Vec<u8>,
    supports_dm_binding: bool,
}

#[wasm_bindgen]
impl KeyPackageInfo {
    #[wasm_bindgen(getter)]
    pub fn credential(&self) -> Vec<u8> {
        self.credential.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn signature_public_key(&self) -> Vec<u8> {
        self.signature_public_key.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn supports_dm_binding(&self) -> bool {
        self.supports_dm_binding
    }
}

#[wasm_bindgen]
pub fn inspect_key_package(bytes: &[u8]) -> Result<KeyPackageInfo, JsError> {
    let mut remaining = bytes;
    let package_in = KeyPackageIn::tls_deserialize(&mut remaining)?;
    if !remaining.is_empty() {
        return Err(JsError::new("Trailing bytes after KeyPackage"));
    }
    let package = validate_key_package(package_in)?;
    let leaf = package.leaf_node();
    let credential = BasicCredential::try_from(leaf.credential().clone())?;
    Ok(KeyPackageInfo {
        credential: credential.identity().to_vec(),
        signature_public_key: leaf.signature_key().as_slice().to_vec(),
        supports_dm_binding: DM_EXTENSIONS
            .iter()
            .all(|extension| leaf.capabilities().extensions().contains(extension)),
    })
}
