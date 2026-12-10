import {REQUEST_KEY, FIELDS, MAX_PHOTOS, newId, newKey, validAccess, readSession, saveSession, rememberAccess, privateLink, api, requireReceipt, readConversation, serviceAvailable, replyEmailAvailable, fileHash, validateSelectedPhoto, keepPhoto, getPhoto, releasePhoto, copyPrivateLink} from './request-api.js';

const form = document.querySelector('#estimate-form');
const fieldset = document.querySelector('#request-fields');
const photoInput = document.querySelector('#photos');
const cameraInput = document.querySelector('#camera-photo');
const photoList = document.querySelector('#photo-list');
const photoError = document.querySelector('#photo-error');
const submit = document.querySelector('#submit-request');
const status = document.querySelector('#request-status');
let selected = [];
let pending = readSession(REQUEST_KEY);
let busy = false;
let selecting = false;
let serviceDown = false;
const HISTORY_KEY = 'everything-gutters.completed-requests.v2';
if (!pending?.payload || pending.payload.schemaVersion !== 2 || !Array.isArray(pending.photos)) pending = null;

function showStatus(text, error = false) {
  status.textContent = text;
  status.classList.toggle('request-error', error);
}
function accessForRequest() { return {id: pending.payload.conversationId, key: pending.payload.accessToken}; }
function savePending() { saveSession(REQUEST_KEY, pending); }
function activePhotos() { return pending.photos.filter(photo => photo.status !== 'removed'); }
function renderPreviousRequests() {
  const history = readSession(HISTORY_KEY);
  const list = document.querySelector('#previous-request-list'); list.replaceChildren();
  for (const saved of Array.isArray(history) ? history : []) {
    const access = {id: saved?.payload?.conversationId, key: saved?.payload?.accessToken};
    if (!saved.complete || !validAccess(access)) continue;
    const item = document.createElement('li'); const link = document.createElement('a');
    link.href = privateLink(access); link.textContent = 'Open saved request ' + access.id.slice(0,8).toUpperCase() + (saved.payload.intake?.details ? ' · ' + saved.payload.intake.details.slice(0,80) : '');
    item.append(link); list.append(item);
  }
  document.querySelector('#previous-requests').hidden = !list.children.length;
}
function lockSubmitted() {
  fieldset.disabled = true;
  photoInput.disabled = true;
  if (cameraInput) cameraInput.disabled = true;
  for (const button of photoList.querySelectorAll('button')) button.disabled = true;
}
function photoMessage(text) {
  photoError.textContent = text;
  photoError.hidden = !text;
}
function displayPhotos() {
  photoList.replaceChildren();
  const items = pending ? activePhotos() : selected;
  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'request-photo-item';
    const file = selected.find(photo => photo.id === item.id);
    if (file?.url) {
      const image = document.createElement('img'); image.src = file.url; image.alt = 'Selected project photo: ' + item.name; li.append(image);
    } else {
      const icon = document.createElement('span'); icon.className = 'queued-photo-icon'; icon.textContent = item.status === 'saved' ? '✓' : 'PHOTO'; icon.setAttribute('aria-hidden', 'true'); li.append(icon);
    }
    const details = document.createElement('div');
    const name = document.createElement('strong'); name.textContent = item.name;
    const info = document.createElement('span'); info.textContent = pending ? item.status === 'saved' ? 'Saved with your request' : item.status === 'client-only' ? 'Still on this device. Text it to (239) 355-3686.' : item.status === 'rejected' ? item.rejection || 'This photo was rejected.' : 'Waiting to upload' : (item.size / 1024 / 1024).toFixed(1) + ' MB';
    details.append(name, info); li.append(details);
    if (!pending) {
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', 'Remove ' + item.name);
      remove.addEventListener('click', () => { if (busy) return; URL.revokeObjectURL(item.url); selected = selected.filter(photo => photo.id !== item.id); displayPhotos(); photoMessage(''); });
      li.append(remove);
    } else if (item.status === 'rejected' && pending.created && !pending.complete) {
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove rejected photo and continue';
      remove.addEventListener('click', () => removeRejectedPhoto(item)); li.append(remove);
    }
    photoList.append(li);
  }
}
async function choosePhotos(event) {
  if (pending || busy || selecting) return;
  selecting = true; submit.disabled = true;
  photoMessage('');
  const files = [...event.target.files];
  const errors = [];
  for (const file of files) {
    if (selected.length >= MAX_PHOTOS) { errors.push('You can add up to six photos.'); break; }
    try { await validateSelectedPhoto(file); } catch (error) { errors.push(file.name + ': ' + error.message); continue; }
    if (selected.some(photo => photo.name === file.name && photo.size === file.size && photo.file.lastModified === file.lastModified)) continue;
    selected.push({id: newId(), file, name: file.name, size: file.size, type: file.type, url: URL.createObjectURL(file)});
  }
  event.target.value = '';
  displayPhotos();
  photoMessage(errors.join(' '));
  selecting = false; submit.disabled = false;
}
photoInput.addEventListener('change', choosePhotos);
cameraInput?.addEventListener('change', choosePhotos);

const JOB_TYPES = ['Gutters', 'Gutter guards', 'Screens', 'Repair', 'Other'];
function selectedJobType() {
  const picked = form.querySelector('input[name="jobType"]:checked')?.value || '';
  return JOB_TYPES.includes(picked) ? picked : '';
}
const gutterProject = document.querySelector('#gutter-project');
const gutterProjectFields = document.querySelector('#gutter-project-fields');
function syncGutterProject() {
  const active = selectedJobType() === 'Gutters';
  gutterProject.hidden = !active;
  gutterProjectFields.disabled = !active;
  if (!active) gutterProject.open = false;
}
for (const input of form.querySelectorAll('input[name="jobType"]')) input.addEventListener('change', syncGutterProject);
gutterProjectFields.addEventListener('invalid', () => { gutterProject.open = true; }, true);
syncGutterProject();
function gutterProjectDetails() {
  const {gutterStyle, gutterRuns, gutterTurns, gutterDownspouts, gutterHeight} = form.elements;
  const runs = gutterRuns.value.trim().replace(/[\r\n\t]+/g, ' ').slice(0, 140);
  const lines = [
    gutterStyle.value && 'Gutter style preference: ' + gutterStyle.selectedOptions[0].textContent,
    runs && 'Approx. straight sections: ' + runs,
    gutterTurns.value !== '' && 'Corners / turns: ' + gutterTurns.value,
    gutterDownspouts.value !== '' && 'Downspouts: ' + gutterDownspouts.value,
    gutterHeight.value && 'Section height: ' + gutterHeight.selectedOptions[0].textContent
  ].filter(Boolean);
  return lines.length ? 'Optional gutter details (customer-provided):\n' + lines.join('\n') : '';
}
function buildPayload() {
  const values = Object.fromEntries(FIELDS.map(field => [field, form.elements[field].value.trim()]));
  const assistantSummary = document.querySelector('#assistant-summary')?.value.trim() || '';
  const inferred = document.querySelector('#assistant-category')?.value;
  const jobType = selectedJobType() || (JOB_TYPES.includes(inferred) ? inferred : '');
  const parts = [];
  if (jobType) parts.push('Job type: ' + jobType);
  if (jobType === 'Gutters') {
    const gutterDetails = gutterProjectDetails();
    if (gutterDetails) parts.push(gutterDetails);
  }
  if (assistantSummary) parts.push(assistantSummary);
  if (values.details) parts.push(parts.length ? 'Additional customer notes:\n' + values.details : values.details);
  values.details = parts.join('\n\n');
  if (values.details.length > 4000) {
    const error = new Error('Nothing was sent. The combined project details are ' + (values.details.length - 4000) + ' characters over the limit. Shorten a note or remove an optional answer, then resend. Your entries are still here.');
    error.code = 'details_too_long';
    throw error;
  }
  if (Object.values(values).some(value => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))) throw new Error('One of your entries contains an unsupported character. Please retype that detail and try again.');
  if (values.email && (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(values.email) || values.email.length > 254 || values.email.split('@')[0].length > 64 || values.email.startsWith('.') || values.email.includes('..') || values.email.includes('.@'))) throw new Error('Please enter a valid reply email, or leave email blank.');
  const digits = values.phone.replace(/\D/g, '');
  if (!/^\+?[\d\s().-]+$/.test(values.phone) || digits.length < 10 || digits.length > 15) throw new Error('Please enter a callback number with 10 to 15 digits.');
  const answers = FIELDS.filter(field => field !== 'email' || values.email).map(field => values[field] ? {field, state: 'provided', answer: values[field]} : {field, state: 'unknown'});
  return {schemaVersion: 2, conversationId: newId(), operationId: newId(), accessToken: newKey(), intake: Object.fromEntries(Object.entries(values).filter(([, value]) => value)), answers};
}
async function preparePending() {
  const payload = buildPayload();
  const photos = [];
  for (const photo of selected) {
    await validateSelectedPhoto(photo.file);
    const metadata = {id: photo.id, operationId: newId(), name: photo.name, size: photo.size, type: photo.type, hash: await fileHash(photo.file), status: 'pending'};
    await keepPhoto({id: photo.id, file: photo.file, operationId: metadata.operationId, hash: metadata.hash});
    photos.push(metadata);
  }
  const prepared = {version: 2, payload, photos, created: false, complete: false};
  saveSession(REQUEST_KEY, prepared);
  pending = prepared;
  rememberAccess(accessForRequest());
  lockSubmitted();
}
function showSuccess() {
  const access = accessForRequest();
  document.querySelector('#request-entry').hidden = true;
  document.querySelector('#request-success').hidden = false;
  const savedCount = activePhotos().filter(photo => photo.status === 'saved').length;
  const localCount = activePhotos().filter(photo => photo.status === 'client-only').length;
  document.querySelector('#success-details').textContent = savedCount
    ? 'Your project details and ' + savedCount + (savedCount === 1 ? ' photo are' : ' photos are') + ' saved with your private request.'
    : 'Your project details are saved with your private request.';
  const photoFallback = document.querySelector('#photo-text-fallback');
  if (photoFallback) photoFallback.hidden = localCount === 0;
  document.querySelector('#open-request').href = privateLink(access);
  document.querySelector('#copy-request-link').onclick = () => copyPrivateLink(access, document.querySelector('#private-request-link'), status);
  showStatus('Got it, John will reach out.');
}
document.querySelector('#start-another-request').addEventListener('click', () => {
  if (!pending?.complete || busy || selecting) return;
  try {
    const history = readSession(HISTORY_KEY);
    const retained = (Array.isArray(history) ? history : []).filter(item => item?.payload?.conversationId !== pending.payload.conversationId);
    saveSession(HISTORY_KEY, [...retained, pending]);
    rememberAccess(accessForRequest());
    try { sessionStorage.removeItem(REQUEST_KEY); } catch { throw new Error('The browser could not open a new request safely. Your completed request is still available.'); }
    for (const photo of selected) URL.revokeObjectURL(photo.url);
    selected = []; pending = null; form.reset(); fieldset.disabled = false; photoInput.disabled = false; if (cameraInput) cameraInput.disabled = false;
    syncGutterProject();
    submit.disabled = false; submit.textContent = 'Send to John →';
    document.querySelector('#request-success').hidden = true; document.querySelector('#request-entry').hidden = serviceDown;
    document.querySelector('#private-request-link').hidden = true; document.querySelector('#request-recovery')?.remove();
    displayPhotos(); photoMessage(''); renderPreviousRequests();
    showStatus('Ready for another project. Your earlier request and private link are listed below.');
    form.elements.phone.focus();
  } catch (error) { showStatus(error.message, true); }
});
async function removeRejectedPhoto(photo) {
  if (busy || !pending?.created || pending.complete || photo.status !== 'rejected') return;
  busy = true; submit.disabled = true;
  try {
    const access = accessForRequest();
    try {
      const confirmed = await api('/conversations/' + access.id + '/operations/' + photo.operationId, {token: access.key});
      const receipt = requireReceipt(confirmed, photo.operationId);
      if (!receipt.photoId) throw new Error('This photo’s saved state could not be confirmed. Retry the same upload.');
      photo.status = 'saved'; photo.photoId = receipt.photoId; delete photo.rejection; savePending();
      showStatus('That photo was already saved. It has been kept with your request.');
    } catch (error) {
      if (error.status !== 404 || error.code !== 'operation_unavailable') throw error;
      photo.status = 'removed'; savePending();
      releasePhoto(photo.id).catch(() => {});
      showStatus('The rejected photo was not saved and has been removed from this upload queue. Continuing your existing request…');
    }
    displayPhotos();
  } catch (error) { showStatus('The photo’s saved state could not be checked, so it has been kept for a safe retry. ' + error.message, true); return; }
  finally { busy = false; submit.disabled = false; }
  form.requestSubmit();
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || selecting) return;
  if (!pending && !form.reportValidity()) return;
  busy = true; submit.disabled = true;
  lockSubmitted();
  let detailsTooLong = false;
  try {
    if (!pending) { showStatus('Keeping your request and selected photos ready for a safe send…'); await preparePending(); }
    const access = accessForRequest();
    if (!pending.created) {
      showStatus('Sending your project details to John…');
      const created = await api('/conversations', {method: 'POST', body: pending.payload});
      requireReceipt(created, pending.payload.operationId);
      if (created.conversation?.id !== access.id) throw new Error('The request receipt did not match. Retry to confirm the same request.');
      pending.created = true; pending.receipt = created.receipt; savePending();
    }
    let position = 0;
    for (const photo of activePhotos()) {
      position++;
      if (photo.status === 'saved' || photo.status === 'client-only') continue;
      if (photo.status === 'rejected') throw new Error('Remove the rejected photo using the action beside it to continue with your other photos.');
      showStatus('Project details saved. Uploading photo ' + position + ' of ' + activePhotos().length + '…');
      const kept = await getPhoto(photo.id);
      if (!kept?.file || kept.operationId !== photo.operationId || await fileHash(kept.file) !== photo.hash) throw new Error('Your request details are saved, but this browser could not reopen ' + photo.name + '. Keep your private link and contact John about the remaining photo.');
      const body = new FormData(); body.set('operationId', photo.operationId); body.set('file', kept.file, photo.name);
      let uploaded;
      try { uploaded = await api('/conversations/' + access.id + '/photos', {method: 'POST', token: access.key, body}); }
      catch (error) {
        if ([400,413,415].includes(error.status)) { photo.status = 'rejected'; photo.rejection = error.message; savePending(); displayPhotos(); throw error; }
        if (error.code === 'route_unavailable' || [404,405,501].includes(error.status)) {
          for (const item of activePhotos()) if (item.status === 'pending') item.status = 'client-only';
          savePending();
          displayPhotos();
          break;
        }
        throw error;
      }
      const receipt = requireReceipt(uploaded, photo.operationId);
      if (!uploaded.photo?.id || receipt.photoId !== uploaded.photo.id) throw new Error('The photo save was not confirmed. Retry to check the same upload.');
      photo.status = 'saved'; photo.photoId = uploaded.photo.id; savePending();
      displayPhotos();
    }
    showStatus('Checking your saved request…');
    const saved = await readConversation(access);
    const uploadedPhotos = activePhotos().filter(photo => photo.status !== 'client-only');
    if (saved.conversation?.id !== access.id || uploadedPhotos.some(photo => !(saved.photos || saved.conversation?.photos || []).some(actual => actual.id === photo.photoId))) throw new Error('The final readback did not include every saved item. Retry to check your existing request.');
    pending.complete = true; pending.completedAt = new Date().toISOString(); savePending();
    // This follows the matched durable operation receipt AND final saved-item
    // readback. Persist before emitting so safe retries/reloads do not recount.
    // No request identifier, contact details, private link, or photo leaves here.
    if (!pending.analyticsRecorded) {
      try {
        pending.analyticsRecorded = true; savePending();
        window.GuttersTelemetry?.requestSaved();
      } catch { /* Analytics cannot undo a saved request. */ }
    }
    for (const photo of pending.photos) releasePhoto(photo.id).catch(() => {});
    showSuccess();
    document.querySelector('#request-success').focus();
  } catch (error) {
    detailsTooLong = error.code === 'details_too_long';
    if (pending && !pending.created && !pending.payload?.intake?.name && (error.code === 'contact_required' || error.code === 'invalid_answer_state')) {
      for (const photo of pending.photos) releasePhoto(photo.id).catch(() => {});
      try { sessionStorage.removeItem(REQUEST_KEY); } catch { /* The customer can still add a name or text John. */ }
      pending = null;
      showStatus('Add your name so this request can be saved, or text your photo and number to (239) 355-3686.', true);
      submit.textContent = 'Send to John →';
      return;
    }
    showStatus((pending?.created ? 'Your project details are saved. ' : '') + error.message, true);
    if (pending?.created) {
      const access = accessForRequest();
      let recovery = document.querySelector('#request-recovery');
      if (!recovery) { recovery = document.createElement('p'); recovery.id = 'request-recovery'; status.after(recovery); }
      const link = document.createElement('a'); link.href = privateLink(access); link.textContent = 'Open your existing private request'; recovery.replaceChildren(link);
    }
    submit.textContent = pending?.created ? 'Retry remaining photos / confirm save →' : pending ? 'Retry the same request →' : 'Send request to John →';
  } finally {
    busy = false; submit.disabled = false;
    if (pending && !pending.complete) displayPhotos();
    if (!pending) { fieldset.disabled = false; photoInput.disabled = false; if (cameraInput) cameraInput.disabled = false; for (const button of photoList.querySelectorAll('button')) button.disabled = false; }
    if (detailsTooLong) {
      const notes = form.elements.details;
      notes.closest('details').open = true;
      notes.focus();
    }
  }
});

if (pending) {
  for (const field of FIELDS) form.elements[field].value = pending.payload.intake[field] || '';
  lockSubmitted(); displayPhotos();
  if (pending.complete) showSuccess();
  else {
    submit.textContent = pending.created ? 'Resume photos / confirm saved request →' : 'Retry the same request →';
    showStatus('Your earlier send is kept in this tab. Retry safely to continue the same request without creating another one.');
  }
}
renderPreviousRequests();
serviceAvailable().then(available => {
  if (available) {
    document.querySelector('#email-field').hidden = !replyEmailAvailable();
    form.elements.email.disabled = !replyEmailAvailable();
    return;
  }
  serviceDown = true;
  document.querySelector('#request-entry').hidden = true;
  lockSubmitted(); submit.disabled = true;
  document.querySelector('#service-notice').hidden = false;
});
