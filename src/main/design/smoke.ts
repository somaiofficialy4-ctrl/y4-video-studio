import { smokeNavigation } from '../smoke-navigation.ts';
import assert from 'node:assert/strict';
import type { BrowserWindow } from 'electron';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { makeCancelSignal } from '@remotion/renderer';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { StudioDatabase } from '../database.ts';
import type { MediaService } from '../media/service.ts';
import { defaultDesign } from '../../design/contracts.ts';
import { catalog } from '../../design/catalog.ts';
import { hyperframesTemplate } from '../../design/hyperframes.ts';
import type { ScriptVersion } from '../../research-contracts.ts';
import type { VoiceService } from '../voice/service.ts';
import { verifyCatalogBatch } from './catalog-batch.ts';
import { thumbnailCatalog } from '../../thumbnail/catalog.ts';
import { platforms, platformPresets } from '../../publishing-contracts.ts';
import { verifyMaster } from '../export/verify.ts';
import { renderMotion, type ProofEngine } from './render.ts';
import type { DesignService } from './service.ts';

export async function smokeDesign({ window, page, directory, database, media, voice, design, proofEngine }: {
  window: BrowserWindow; page: string; directory: string; database: StudioDatabase;
  media: MediaService; voice: VoiceService; design: DesignService; proofEngine: ProofEngine;
}) {
  const brandFixture = join(directory, 'design-logo.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x38bdf8:s=128x96', '-frames:v', '1',
    '-threads', '1', '-update', '1', brandFixture], { timeout: 10_000 });
  const motionProject = database.create({ title: 'Local Motion Proof Fixture', category: 'AI', notes: '' });
  await window.loadFile(page);
  const typographyHeadline = process.env.Y4_VERIFY_TYPOGRAPHY === '1'
    ? 'Tiknoolajiyadda cusub iyo go’aamada amniga xogta' : '';
  const scriptText = 'Ma ogtahay telefoonka?\r\n\r\nWaxaan eegaynaa  shaqada.\r\nLa wadaag asxaabta.\r\n';
  const approved: ScriptVersion = await window.webContents.executeJavaScript(`
    (async () => {
      ${smokeNavigation}
      const project = '${motionProject.id}';
      const text = ${JSON.stringify(scriptText)};
      const button = (label) => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label);
      async function waitFor(read, label) {
        for (let i = 0; i < 200; i++) {
          const result = read();
          if (result) return result;
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        throw new Error(label + ' did not become ready. ' + (document.querySelector('[role=alert]')?.textContent ?? ''));
      }
      const field = (label) => [...document.querySelectorAll('label')].find(node =>
        node.firstChild?.textContent.trim() === label)?.querySelector('input, textarea, select');
      function fill(field, value) {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
        field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
      }
      await tool('Content Import');
      const projectSelect = await waitFor(() => [...document.querySelectorAll('select')].find(node =>
        [...node.options].some(option => option.value === project)), 'Content project');
      fill(projectSelect, project);
      (await waitFor(() => button('Import Ready-to-Use Script'), 'Ready script input')).click();
      const file = await waitFor(() => field('Open TXT or Markdown file'), 'Markdown input');
      const data = new DataTransfer();
      data.items.add(new File([text], 'narration.md', { type: 'text/markdown' }));
      file.files = data.files;
      file.dispatchEvent(new Event('change', { bubbles: true }));
      (await waitFor(() => button('Save original source')?.matches(':enabled') && button('Save original source'), 'Original file save')).click();
      await waitFor(() => document.body.textContent.includes('Original source saved in this project.'), 'Original source commit');
      if (${JSON.stringify(typographyHeadline)}) {
        fill(await waitFor(() => field('Publication headline'), 'Publication headline'), ${JSON.stringify(typographyHeadline)});
      }
      (await waitFor(() => button('Use Original Script')?.matches(':enabled') && button('Use Original Script'), 'Original draft')).click();
      await waitFor(() => document.body.textContent.includes('Saved script draft 1.'), 'Local source draft');
      const draft = await window.studioContent.state(project);
      const source = await window.studioContent.source({ project, id: draft.script.imported.id });
      if (source.file !== 'narration.md' || source.format !== 'markdown' || source.text !== text ||
        draft.script.imported.verbatim !== text || !button('Approve imported script')?.disabled) {
        throw new Error('Original text or draft review gate was lost.');
      }
      const exact = field('Narration draft').value;
      fill(field('Narration draft'), exact + ' Unsaved edit');
      (await waitFor(() => button('Fact Check')?.disabled === false && button('Fact Check'), 'Script-specific research')).click();
      await waitFor(() => document.querySelector('main')?.dataset.studioTool === 'Research Center' &&
        document.body.innerText.includes('Claims from the imported script'), 'Imported claim view');
      button('Return to Content Import').click();
      await waitFor(() => document.querySelector('main')?.dataset.studioTool === 'Content Import', 'Return to Content Import');
      if (!field('Narration draft').value.endsWith(' Unsaved edit')) throw new Error('Draft editor text was lost when returning from research.');
      (await waitFor(() => button('Continue in Draft Preview Mode')?.disabled === false &&
        button('Continue in Draft Preview Mode'), 'Draft Preview Mode')).click();
      const warning = 'Draft Preview — factual verification pending. Not ready for publication.';
      await waitFor(() => document.querySelector('main')?.dataset.studioTool === 'Voice Studio' &&
        document.querySelector('.draft-preview-warning')?.textContent === warning, 'Voice Studio draft warning');
      for (const pageName of ['Storyboard', 'Media Library', 'Design Studio', 'Timeline Editor', 'Video Preview', 'Export Center']) {
        await tool(pageName);
        await waitFor(() => document.querySelector('main')?.dataset.studioTool === pageName &&
          document.querySelector('.draft-preview-warning')?.textContent === warning, pageName + ' draft warning');
        if (pageName === 'Storyboard') {
          (await waitFor(() => button('Open Timeline Editor'), 'Storyboard timeline shortcut')).click();
          await waitFor(() => document.querySelector('main')?.dataset.studioTool === 'Timeline Editor' &&
            [...document.querySelectorAll('select')].some(node => node.value === project) &&
            button('Import Storyboard')?.disabled &&
            document.querySelector('#timeline-import-reason')?.textContent.includes('Accept a take'), 'Draft import prerequisite');
        }
        if (pageName === 'Design Studio') {
          await waitFor(() => button('Approve design')?.disabled && button('Render three-second proof')?.disabled === false, 'Draft proof available while final approval is gated');
        }
        if (pageName === 'Video Preview') await waitFor(() => document.querySelector('.design-screen'), 'Draft local playback');
        if (pageName === 'Export Center') {
          await waitFor(() => button('Choose folder and export')?.disabled, 'Draft export gate');
          const blocked = await window.studioExport.start(project).then(() => false, () => true);
          if (!blocked) throw new Error('Draft export should stay unavailable.');
        }
      }
      await tool('Content Import');
      await waitFor(() => document.querySelector('main')?.dataset.studioTool === 'Content Import' &&
        button('Save factual and rights review'), 'Review after Draft Preview');
      const current = await window.studioContent.state(project);
      if (current.script.revision !== draft.script.revision || !current.preview) throw new Error('Draft Preview altered the saved revision.');
      (await waitFor(() => button('Use Original Script')?.matches(':enabled') && button('Use Original Script'), 'Repeated original action')).click();
      await waitFor(() => document.body.innerText.includes('Saved script draft 1.'), 'Unchanged original action');
      if ((await window.studioResearch.scripts(project)).versions.length !== 1) throw new Error('Repeated original action created a revision.');
      fill(field('Factual verification'), 'no-factual-claims');
      fill(field('Reuse rights and attribution'), 'Original smoke fixture written by the studio.');
      const rights = [...document.querySelectorAll('label')].find(node => node.textContent.includes('I reviewed the exact saved wording'));
      rights.querySelector('input').click();
      (await waitFor(() => button('Save factual and rights review')?.disabled === false && button('Save factual and rights review'),
        'Explicit factual and rights review')).click();
      (await waitFor(() => button('Approve imported script')?.disabled === false && button('Approve imported script'), 'Import approval')).click();
      await waitFor(() => document.body.textContent.includes('Script approved. Continue to Voice Studio.'), 'Approved import status');
      const result = await window.studioContent.state(project);
      if (!result.review || result.script.state !== 'approved' || result.script.imported.verbatim !== text) {
        throw new Error('Approved source wording or review was lost.');
      }
      return result.script;
    })()
  `);
  console.log('Phase 7B.1 verified local import, idempotent drafts, research return, Draft Preview navigation and explicit production approval');
  const speechRequest = JSON.stringify({ project: motionProject.id, scriptRevision: approved.revision, forceReview: false, provider: 'gemini' });
  const take = await window.webContents.executeJavaScript(`
    (async () => {
      ${smokeNavigation}
      const options = ${speechRequest};
      const voice = window.studioVoice;
      async function waitFor(read, label) {
        for (let i = 0; i < 200; i++) {
          const result = read();
          if (result) return result;
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        throw new Error(label + ' did not become ready.');
      }
      const button = (label) => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label);
      await tool('Voice Studio');
      const projectSelect = await waitFor(() => [...document.querySelectorAll('select')].find(node =>
        [...node.options].some(option => option.value === options.project)), 'Gemini fixture project');
      if (projectSelect.value !== options.project) {
        projectSelect.value = options.project;
        projectSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const provider = await waitFor(() => [...document.querySelectorAll('select')].find(node =>
        [...node.options].some(option => option.value === 'gemini')), 'Provider selection');
      provider.value = 'gemini';
      provider.dispatchEvent(new Event('change', { bubbles: true }));
      const authorizeSpeech = () => [...document.querySelectorAll('input[type="checkbox"]')].find(node =>
        node.closest('label')?.textContent.includes('authorize one Gemini speech request'));
      const authorization = await waitFor(authorizeSpeech, 'One-request authorization');
      if (!button('Generate Gemini test')?.disabled) throw new Error('Gemini generation enabled without permission.');
      authorization.click();
      (await waitFor(() => !button('Generate Gemini test')?.disabled && button('Generate Gemini test'), 'Gemini test control')).click();
      const audio = await waitFor(() => document.querySelector('audio[aria-label="Charon voice test"]'), 'Gemini audition audio');
      audio.muted = true;
      await audio.play();
      await waitFor(() => audio.currentTime > 0.15, 'Gemini audition playback');
      audio.pause();
      const sample = (await voice.state(options.project)).samples.find(item => item.provider === 'gemini');
      if (!sample || Math.abs(sample.duration - 6) > 0.03 || sample.status !== 'preview') throw new Error('Gemini audition metadata failed.');
      let denied = false;
      try { await voice.generate({ ...options, confirmed: true }); } catch { denied = true; }
      if (!denied) throw new Error('Gemini sample approval was bypassed.');
      await tool('Script Editor');
      await tool('Voice Studio');
      await waitFor(authorizeSpeech, 'Restored Gemini provider');
      if (authorizeSpeech().checked) throw new Error('Speech authorization survived workspace navigation.');
      (await waitFor(() => {
        const approve = button('Approve Gemini test and prefer voice');
        return approve && !approve.disabled && approve;
      }, 'Gemini cached audition approval')).click();
      await waitFor(() => document.body.textContent.includes('this project’s preferred voice'), 'Gemini preference');
      if ((await voice.state(options.project)).preferredGemini?.voice !== 'Charon') throw new Error('Gemini preference did not persist.');
      const result = await voice.generate({ ...options, confirmed: true });
      if (result.provider !== 'gemini' || Math.abs(result.duration - 58) > 0.03 || result.status !== 'preview') {
        throw new Error('Gemini narration metadata failed: ' + JSON.stringify(result));
      }
      return result;
    })()
  `);
  voice.review(motionProject.id, take.id, 'approved');
  const draftDesign = design.state(motionProject.id);
  assert.ok(draftDesign.issues.length);
  const draftProof = await design.renderProof(motionProject.id, draftDesign.revision, 'landscape');
  verifyMotion(proofEngine.file(draftProof.url.split('/').at(-1)!).path, 768, 432, 3);
  assert.throws(() => design.productionInputs(motionProject.id, draftDesign.revision));
  console.log('Draft design proof rendered without complete footage or final approval.');
  console.log('Gemini TTS smoke verified audition, explicit approval, measured local WAV and archived narration via mocked synthesis');
  if (process.env.Y4_VERIFY_VOICE_TEMPO === '1') {
    const timing = await window.webContents.executeJavaScript(`
      (async () => {
      ${smokeNavigation}
        const project = '${motionProject.id}';
        const original = '${take.id}';
        const voice = window.studioVoice;
        const button = (label) => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label);
        async function waitFor(read, label) {
          for (let i = 0; i < 300; i++) {
            const result = await read();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          throw new Error(label + ' did not become ready.');
        }
        await tool('Storyboard');
        await waitFor(() => document.querySelector('main')?.dataset.studioTool === 'Storyboard', 'Storyboard navigation');
        await tool('Voice Studio');
        (await waitFor(() => !button('Fit to 58 seconds')?.disabled && button('Fit to 58 seconds'), 'Tempo control')).click();
        const adjusted = await waitFor(async () => (await voice.state(project)).versions.find(item => item.adjustment?.original === original), 'Adjusted take');
        if (adjusted.status !== 'preview') throw new Error('An adjustment must start as a preview.');
        (await waitFor(() => button('Compare Original & Adjusted'), 'Compare button')).click();
        const audio = await waitFor(() => document.querySelector('audio[aria-label="Adjusted narration"]'), 'Adjusted preview');
        await waitFor(() => document.querySelector('audio[aria-label="Original narration"]'), 'Original preview');
        audio.muted = true;
        await audio.play();
        await waitFor(() => audio.currentTime > 0.15, 'Adjusted playback');
        audio.pause();
        if (!button('Approve Voiceover').disabled) throw new Error('Listening confirmation was bypassed.');
        const confirm = [...document.querySelectorAll('label')].find(node => node.textContent.includes('I listened to the adjusted narration'));
        confirm.querySelector('input').click();
        button('Approve Voiceover').click();
        await waitFor(async () => (await voice.state(project)).versions.find(item => item.id === adjusted.id)?.status === 'approved', 'Adjusted approval');
        (await waitFor(() => !button('Restore Original')?.disabled && button('Restore Original'), 'Restore original')).click();
        await waitFor(async () => (await voice.state(project)).versions.find(item => item.id === original)?.status === 'approved', 'Original approval');
        return adjusted.duration;
      })()
    `);
    assert.ok(timing >= 57.96 && timing <= 58);
    console.log('Voice tempo smoke verified local fitting, both previews, explicit review, and restoring the original.');
  }
  media.plan(motionProject.id);
  const motionClips: string[] = [];
  for (let index = 0; index < 4; index++) {
    const path = join(directory, `motion-${index}.mp4`);
    await promisify(execFile)('ffmpeg', ['-v', 'error', '-f', 'lavfi',
      '-i', `testsrc2=size=${index % 2 ? '180x320' : '320x180'}:rate=30:duration=${index < 2 ? 13 - index : 26}`,
      '-vf', `hue=h=${index * 65}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', path], { timeout: 20_000 });
    const asset = await media.importVideo(motionProject.id, path, index < 2 ? `Smartphone motion ${index}` : `Motion clip ${index}`, null, 'Owned smoke fixture');
    motionClips.push(media.review(motionProject.id, asset.id, true, '').id);
  }
  const opening = media.plan(motionProject.id).scenes[0];
  assert.equal(opening.clips.length, 2);
  assert.ok(opening.clips.every((clip) => clip.edit === 'motion' && clip.sourceIn > 0));
  media.assign({ project: motionProject.id, voice: take.id, scene: 1, assets: [motionClips[2]] });
  media.assign({ project: motionProject.id, voice: take.id, scene: 2, assets: [motionClips[3]] });
  // Reload the renderer's project list so the project created through the fixture is selectable.
  await window.loadFile(page);
  const motionSmoke = await window.webContents.executeJavaScript(`
    (async () => {
      ${smokeNavigation}
      const button = (label) => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label);
      const select = (value) => [...document.querySelectorAll('select')].find(node => [...node.options].some(option => option.value === value));
      const change = (node, value) => { node.value = value; node.dispatchEvent(new Event('change', { bubbles: true })); };
      async function waitFor(read, label) {
        for (let i = 0; i < 220; i++) {
          const value = read();
          if (value) return value;
          await new Promise(resolve => setTimeout(resolve, 35));
        }
        throw new Error(label + ' did not become ready.');
      }
      await tool('Design Studio');
      const project = '${motionProject.id}';
      change(await waitFor(() => select(project), 'Design project'), project);
      const api = window.studioDesign;
      const state = await api.state(project);
      if (state.recommendation !== 'showcase' || state.manifest.scenes[0].clips.length !== 2 || state.issues.length !== 1) {
        throw new Error('Unexpected design fixture inputs ' + JSON.stringify(state.issues));
      }
      const frame = await waitFor(() => document.querySelector('[data-template=showcase] [data-stage]'), 'Landscape stage');
      if (!frame.style.width || document.querySelectorAll('.design-choice').length !== ${Math.min(12, catalog.length)}) throw new Error('Design gallery missing.');
      document.querySelector('[aria-label="Template engine"] button:last-child').click();
      const search = [...document.querySelectorAll('label')].find(node => node.textContent.includes('Template search')).querySelector('input');
      const inputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const searchFor = (value) => { inputValue.call(search, value); search.dispatchEvent(new Event('input', {bubbles: true})); };
      searchFor('Interface Walkthrough');
      await waitFor(() => document.querySelectorAll('.design-choice').length === 1 &&
        [...document.querySelectorAll('.design-choice')].some(node => node.textContent.includes('Interface Walkthrough')), 'HyperFrames filter');
      document.querySelector('[aria-label="Add Interface Walkthrough to favorites"]').click();
      await waitFor(() => document.querySelector('[aria-label="Remove Interface Walkthrough from favorites"]')?.getAttribute('aria-pressed') === 'true',
        'Saved gallery favorite');
      button('Favorites').click();
      await waitFor(() => document.querySelectorAll('.design-choice').length === 1, 'Favorites collection');
      button('Browse').click();
      document.querySelector('[aria-label="Template engine"] button:first-child').click();
      searchFor('');
      await waitFor(() => document.querySelectorAll('.design-choice').length === ${Math.min(12, catalog.length)}, 'Full gallery');
      if (${process.env.Y4_VERIFY_CATALOG_SCALE === '1'}) {
        const start = performance.now();
        const pages = Math.ceil(${catalog.length} / 12);
        const ids = new Set();
        for (let page = 1; page <= pages; page++) {
          if (page > 1) {
            button('Next templates').click();
            await waitFor(() => document.body.textContent.includes('Page ' + page + ' of ' + pages), 'Catalog page ' + page);
          }
          const cards = [...document.querySelectorAll('.design-choice')];
          if (cards.length > 12 || [...document.querySelectorAll('.design-gallery img')].some(img => img.loading !== 'lazy')) {
            throw new Error('Catalog page exceeded its card or poster budget.');
          }
          cards.forEach(card => ids.add(card.textContent));
        }
        if (ids.size !== ${catalog.length} || !button('Next templates').disabled) throw new Error('Catalog pagination skipped designs.');
        document.querySelector('[aria-label="Template engine"] button:last-child').click();
        document.querySelector('[aria-label="Template engine"] button:first-child').click();
        await waitFor(() => button('Previous templates')?.disabled === true, 'Catalog reset');
        window.y4GallerySmoke = { pages, cards: ids.size, milliseconds: Math.round(performance.now() - start) };
      }
      (await waitFor(() => button('Import original Y4 logo'), 'Logo picker')).click();
      await waitFor(() => document.querySelector('[data-y4-logo]')?.naturalWidth > 0, 'Imported logo');
      const template = [...document.querySelectorAll('.design-choice')].find(node => node.textContent.includes('Website and App Demonstration'));
      template.click();
      await waitFor(() => document.querySelector('[data-template=demo]'), 'Manual design change');
      change(select('editorial'), 'editorial');
      await waitFor(() => [...document.querySelectorAll('[data-template=demo] div')].some(node => node.style.fontFamily.includes('Georgia')),
        'Live typography customization');
      button('Save design').click();
      (await waitFor(() => button('Approve design')?.disabled === false && button('Approve design'), 'Design approval')).click();
      await waitFor(() => document.querySelectorAll('[role=status]').length &&
        document.body.textContent.includes('Design approved.'), 'Approved design');
      change(select('portrait'), 'portrait');
      await waitFor(() => document.querySelector('.design-screen.portrait [data-template=demo]'), 'Portrait stage');
      button('Outro').click();
      await waitFor(() => document.querySelector('[data-outro-logo]')?.naturalWidth > 0 &&
        document.querySelector('[data-outro]')?.textContent.trim() === 'Follow Me', 'Timed branded outro');
      button('Opening').click();
      const video = await waitFor(() => document.querySelector('.design-screen video'), 'Approved footage in player');
      const play = await waitFor(() => document.querySelector('.design-screen button[aria-label="Play video"]'), 'Design play control');
      play.click();
      try {
        await waitFor(() => video.currentTime > 0.15 && !video.paused, 'Proxy playback');
        await waitFor(() => [...document.querySelectorAll('.design-screen audio')].some(audio => audio.currentTime > 0.15), 'Approved audio playback');
      } catch (error) {
        const audio = document.querySelector('.design-screen audio');
        throw new Error(error.message + ' ' + JSON.stringify({ video: video.currentSrc, ready: video.readyState,
          error: video.error?.message, audio: audio?.currentSrc, audioReady: audio?.readyState, audioError: audio?.error?.message }));
      }
      if (!video.muted) throw new Error('Source footage must remain muted.');
      document.querySelector('.design-screen button[aria-label="Pause video"]')?.click();
      const approved = await api.state(project);
      if (approved.approval !== 'approved' || approved.settings.template !== 'demo' || approved.settings.style?.font !== 'editorial') throw new Error('Design was not persisted.');
      const badStyle = { ...approved.settings, style: { ...approved.settings.style, font: 'invalid' } };
      let malformedStyleDenied = false;
      try { await api.save({ project, revision: approved.revision, settings: badStyle }); } catch { malformedStyleDenied = true; }
      if (!malformedStyleDenied) throw new Error('Invalid custom style escaped the IPC allowlist.');
      const usage = await api.gallery();
      if (usage.recent[0] !== 'demo' || !usage.favorites.includes('hf-interface-walkthrough')) {
        throw new Error('Template usage or favorites were not saved.');
      }
      await tool('Timeline Editor');
      await waitFor(() => document.querySelector('main')?.dataset.studioTool === 'Timeline Editor', 'Timeline page');
      change(await waitFor(() => select(project), 'Timeline project'), project);
      const importButton = await waitFor(() => {
        const message = document.querySelector('[role=alert]')?.textContent;
        if (message) throw new Error('Timeline could not load: ' + message);
        const node = button('Import Storyboard');
        return node && !node.disabled && node;
      }, 'Storyboard import');
      importButton.click();
      await waitFor(() => document.body.textContent.includes('Timing checks passed.'), 'Timeline import diagnostics');
      const timeline = window.studioTimeline;
      const imported = await timeline.state(project);
      if (imported.content.scenes[0].clips.length !== 2 ||
        [...document.querySelectorAll('.timeline-tracks b')].map(node => node.textContent).join(',') !==
          'Narration,Video footage,Motion graphics,Branding and outro' ||
        (await api.state(project)).approval !== 'outdated') throw new Error('Timeline tracks or approval invalidation missing.');
      const timelineAudio = await waitFor(() => document.querySelector('[aria-label="Approved timeline narration"]'), 'Timeline narration control');
      await waitFor(() => timelineAudio.readyState > 0, 'Timeline narration metadata');
      document.querySelector('[aria-label="Scene 1 clip 2"]').click();
      await waitFor(() => timelineAudio.currentTime > 1.5, 'Timeline seek');
      change(select('portrait'), 'portrait');
      await waitFor(() => document.querySelector('.timeline-preview.portrait video')?.readyState > 0, 'Portrait proxy seek');
      if (!imported.content.scenes[0].clips.every(clip => clip.edit === 'motion' && clip.trim > 0)) throw new Error('Automatic trims lost on import');
      document.querySelector('[aria-label="Scene 2 clip 1"]').click();
      await waitFor(() => document.querySelector('[aria-label="Scene 2 clip 1"][aria-pressed=true]'), 'Second scene controls');
      const frameCount = document.querySelector('input[name=frames]');
      const motion = document.querySelector('input[name=motion]');
      if (Number(frameCount.value) !== imported.content.scenes[1].frames || !motion.checked) throw new Error('Timeline timing controls incorrect.');
      motion.click();
      button('Save scene').click();
      (await waitFor(() => button('Undo')?.disabled === false && button('Undo'), 'Undo saved scene')).click();
      (await waitFor(() => button('Redo')?.disabled === false && button('Redo'), 'Redo saved scene')).click();
      await waitFor(() => document.querySelector('input[name=motion]')?.checked === false && !button('Undo').disabled, 'Restored scene edit');
      const edited = await timeline.state(project);
      if (edited.content.scenes[1].motion || edited.issues.length ||
        JSON.stringify(edited.content.scenes.map(({ from, frames, clips }) => [from, frames, clips])) !==
          JSON.stringify(imported.content.scenes.map(({ from, frames, clips }) => [from, frames, clips]))) {
        throw new Error('Motion edit changed approved timing.');
      }
      button('Open Design Studio').click();
      (await waitFor(() => button('Approve design')?.disabled === false && button('Approve design'), 'Updated design approval')).click();
      await waitFor(() => document.body.textContent.includes('Design approved.'), 'Reapproved edited design');
      const updated = await api.state(project);
      if (updated.approval !== 'approved' || updated.manifest.scenes[1].motion !== false || !updated.manifest.scenes[0].motion) throw new Error('Design missed timeline content.');
      await tool('Video Preview');
      await waitFor(() => document.querySelector('main')?.dataset.studioTool === 'Video Preview', 'Video Preview page');
      const preview = await waitFor(() => document.querySelector('.design-screen.landscape [data-template=demo]'), 'Approved video preview');
      if (!preview) throw new Error('Approved local video is unavailable.');
      change(select('portrait'), 'portrait');
      await waitFor(() => document.querySelector('.design-screen.portrait [data-template=demo]'), 'Approved portrait preview');
      button('Outro').click();
      await waitFor(() => document.querySelector('[data-outro]')?.textContent.trim() === 'Follow Me', 'Approved preview outro');
      return updated.revision;
    })()
  `);
  if (process.env.Y4_VERIFY_CATALOG_SCALE === '1') {
    const sample = await window.webContents.executeJavaScript('window.y4GallerySmoke');
    assert.equal(sample?.cards, catalog.length);
    console.log(`Catalog gallery mounted at most 12 cards per page · ${sample.pages} pages · ${sample.cards} designs · ${sample.milliseconds} ms`);
  }
  console.log('Phase 7A verified Storyboard import, four timing tracks, proxy seeking, persistent edits, undo/redo and Design Studio reapproval');
  const engineCase = process.argv.find((arg) => arg.startsWith('--y4-engine-case='))?.split('=')[1];
  if (process.env.Y4_VERIFY_DIRECTOR === '1' || engineCase) {
    const project = motionProject.id;
    const results = await window.webContents.executeJavaScript(`
      (async () => {
      ${smokeNavigation}
        const project = '${project}';
        const button = (text) => [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === text);
        const wait = async (predicate) => {
          for (let tries = 0; tries < 200; tries++) {
            const found = predicate();
            if (found) return found;
            await new Promise((resolve) => setTimeout(resolve, 30));
          }
          throw new Error('Director page did not become ready.');
        };
        await tool('AI Director');
        await wait(() => !button('Propose production plan')?.disabled && button('Propose production plan'));
        const api = window.studioDirector;
        let plan = await api.propose({ project, revision: 0, source: 'provided-script', request: 'Fadlan eeg naqshad', format: 'portrait' });
        const update = (change, token) => api.change({ project, revision: plan.revision, change, token });
        plan = await update('approve');
        const before = plan.next;
        if (before?.action !== 'look' || !before.looks.every((item) => item.typography)) throw new Error('Director look proposal missing.');
        plan = await update('apply', before.token);
        plan = await update('pause');
        const halted = plan.status;
        plan = await update('resume');
        await wait(() => {
          const progress = document.querySelector('[aria-label="Director production progress"]');
          const bar = progress?.querySelector('progress');
          return bar && bar.max === plan.progress.total &&
            bar.value === plan.progress.completed &&
            progress.textContent.includes('milestones complete');
        });
        await wait(() => {
          const progress = document.querySelector('[aria-label="Director production progress"]');
          return progress?.parentElement?.textContent.includes('active · Revision ' + plan.revision);
        });
        const timeline = await window.studioTimeline.state(project);
        const design = await window.studioDesign.state(project);
        return { halted, status: plan.status, language: plan.language, typography: !!timeline.content.scenes[0].typography, approval: design.approval };
      })()
    `);
    assert.deepEqual(results, { halted: 'paused', status: 'active', language: 'Somali', typography: true, approval: 'outdated' });
    console.log('Phase 8 Electron smoke verified the imported script, Director navigation, approval, scene typography, pause/resume, and design invalidation.');
    if (process.env.Y4_VERIFY_PUBLISHING === '1') {
      const covers = await window.webContents.executeJavaScript(`
        (async () => {
      ${smokeNavigation}
          const project = '${project}';
          const api = window.studioPhase9;
          const presets = ${JSON.stringify(platformPresets)};
          const layouts = ${JSON.stringify([thumbnailCatalog.find(({ engine }) => engine === 'Remotion')!.id,
            thumbnailCatalog.find(({ engine }) => engine === 'HyperFrames')!.id])};
          const button = (text) => [...document.querySelectorAll('button')].find(item => item.textContent.trim() === text);
          await tool('Thumbnail Studio');
          for (let i = 0; i < 120 && !button('Save revision'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
          if (!button('Save revision')) throw new Error('Thumbnail Studio did not render.');
          const created = {};
          for (const [index, destination] of Object.keys(presets).entries()) {
            const state = await api.thumbnail(project);
            if (!state.ready || state.headline === 'Local Motion Proof Fixture') throw new Error('Thumbnail publication headline missing.');
            const captured = index === 0 ? await api.thumbnailAsset({ project, kind: 'footage', id: state.footage[0].id, seconds: .3 }) : state;
            const saved = await api.thumbnailSave({ project, head: null, spec: {
              template: layouts[index % 2], format: presets[destination].format, platform: destination, headline: 'Tijaabada Gemini',
              typography: { design: 'automatic' }, background: '#FFFFFF', image: index === 0 ? captured.assets[0].id : null,
              x: 50, y: 50, zoom: 100, framing: 'cover', logo: 'left'
            } });
            const candidate = saved.alternatives.find(item => item.spec.platform === destination);
            if (!(await api.thumbnailApprove({ project, id: candidate.id, confirmed: true }).then(() => false, () => true))) throw new Error('Rendering gate bypassed.');
            const rendered = (await api.thumbnailRender({ project, id: candidate.id })).alternatives.find(item => item.id === candidate.id);
            if (!rendered.preview || rendered.approved) throw new Error('Rendered thumbnail requires approval.');
            const approved = (await api.thumbnailApprove({ project, id: candidate.id, confirmed: true })).alternatives.find(item => item.id === candidate.id);
            if (!approved.approved) throw new Error('Thumbnail approval was not stored.');
            created[destination] = candidate.id;
          }
          return created;
        })()
      `);
      assert.equal(Object.keys(covers).length, 4);
      console.log('Phase 9B rendered and approved local Remotion and HyperFrames covers for all four destinations.');
    }
    if (process.env.Y4_VERIFY_DIRECTOR_REVIEWS === '1') {
      const result = await window.webContents.executeJavaScript(`
        (async () => {
          const project = '${project}';
          const timeline = await window.studioTimeline.state(project);
          await window.studioTimeline.change({ project, epoch: timeline.epoch, edit: {
            kind: 'design', scene: 1, template: 'hf-interface-walkthrough'
          } });
          const design = await window.studioDesign.state(project);
          const approved = await window.studioDesign.approve({ project, revision: design.revision });
          let plan = await window.studioDirector.state(project);
          for (const format of ['landscape', 'portrait']) {
            const result = await window.studioDesign.renderProductionReview({ project, revision: approved.revision, format });
            if (!result.url || !Array.isArray(result.findings)) throw new Error('Missing review or QC result for ' + format);
            plan = await window.studioDirector.change({ project, revision: plan.revision, change: 'review', token: plan.reviewToken, format });
          }
          plan = await window.studioDirector.change({ project, revision: plan.revision, change: 'finalize', token: plan.reviewToken });
          return { approved: plan.finalCurrent, reviewed: plan.reviewed, history: plan.history?.length };
        })()
      `);
      assert.deepEqual(result, { approved: true, reviewed: ['landscape', 'portrait'], history: 3 });
      console.log('Phase 8 rendered, scanned and reviewed both native 60-second mixed-engine masters, then recorded final approval.');
      if (process.env.Y4_VERIFY_EXPORT === '1') {
        const output = await window.webContents.executeJavaScript(`
          (async () => {
            const project = '${project}';
            const api = window.studioExport;
            const start = () => api.start(project);
            const wait = async () => {
              for (;;) {
                const { job } = await api.state(project);
                if (job && !['queued', 'running'].includes(job.status)) return job;
                await new Promise((resolve) => setTimeout(resolve, 500));
              }
            };
            await start();
            for (;;) {
              const { job } = await api.state(project);
              if (job.status === 'failed') throw new Error(job.detail);
              if (job.progress > 0) {
                await api.cancel({ project, id: job.id });
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 250));
            }
            if ((await wait()).status !== 'cancelled') throw new Error('Export cancellation failed.');
            await start();
            const complete = await wait();
            if (complete.status !== 'complete') throw new Error(complete.detail);
            return complete.output;
          })()
        `);
        for (const [format, width, height] of [['landscape', 1920, 1080], ['portrait', 1080, 1920]] as const) {
          const master = join(output, `${format}.mp4`);
          verifyMotion(master, width, height, 60);
          verifyNarration(master, 58);
          verifyOutro(master, 59.8);
          verifyMotionSamples(master);
        }
        console.log('Phase 9A cancelled and retried an export, verified both native mixed-engine masters and checked narration and outro.');
        if (process.env.Y4_VERIFY_PUBLISHING === '1') {
          const result = await window.webContents.executeJavaScript(`
            (async () => {
              const project = '${project}';
              const api = window.studioPhase9;
              let state = await api.publishing(project);
              if (!state.masters.length) throw new Error('Verified masters are unavailable.');
              for (const destination of ${JSON.stringify(platforms)}) {
                const row = state.publications.find(item => item.platform === destination);
                const thumbnail = state.thumbnails.find(item => item.spec.platform === destination).id;
                state = await api.publishingSave({ project, platform: destination, version: row.version,
                  metadata: { ...row.metadata, master: state.masters[0].id, thumbnail, checklist: true } });
                const saved = state.publications.find(item => item.platform === destination);
                if (!(await api.publishingApprove({ project, platform: destination, version: saved.version, confirmed: false }).then(() => false, () => true))) {
                  throw new Error('Publishing consent was bypassed.');
                }
                state = await api.publishingApprove({ project, platform: destination, version: saved.version, confirmed: true });
              }
              state = await api.publishingExport({ project, platforms: ${JSON.stringify(platforms)} });
              if (!state.publications.every(item => item.status === 'exported')) throw new Error('Package state was not persisted.');
              const youtube = state.publications.find(item => item.platform === 'youtube');
              if (!(await api.publishingRecord({ project, platform: 'youtube', version: youtube.version,
                url: 'https://youtu.be/local-fixture', confirmed: false }).then(() => false, () => true))) throw new Error('Manual confirmation was bypassed.');
              const response = await api.publishingRecord({ project, platform: 'youtube', version: youtube.version,
                url: 'https://youtu.be/local-fixture', confirmed: true });
              if (!response.publications.some(item => item.status === 'published')) throw new Error('Manual publication state missing.');
              return Object.fromEntries(state.publications.map(item => [item.platform, item.folder]));
            })()
          `);
          for (const destination of platforms) {
            const folder = result[destination];
            const metadata = JSON.parse(readFileSync(join(folder, 'validation.json'), 'utf8'));
            assert.equal(metadata.format, platformPresets[destination].format);
            assert.equal(metadata.frames, 1800);
            assert.ok(statSync(join(folder, 'cover.jpg')).size > 100);
          }
          assert.equal(statSync(join(result.youtube, 'video.mp4')).ino, statSync(join(result.facebook, 'video.mp4')).ino);
          console.log('Phase 9B verified four manual packages from two native masters, metadata and user-entered publication history.');
        }

      }

    }
    if (process.env.Y4_VERIFY_ENGINE_MATRIX === '1' || engineCase) {
      if (engineCase && !/^(remotion|hyperframes)-(landscape|portrait)$/.test(engineCase)) throw new Error('Unknown native engine test case.');
      const current = design.state(project);
      const approved = design.approve(project, current.revision);
      const inputs = design.productionReviewInputs(project, approved.revision);
      const bundlePath = join(dirname(page), 'motion');
      for (const [engine, template] of [['Remotion', 'demo'], ['HyperFrames', 'hf-interface-walkthrough']] as const) {
        const state = { ...inputs.state, settings: { ...inputs.state.settings, template },
          manifest: { ...inputs.state.manifest, scenes: inputs.state.manifest.scenes.map((scene) => ({ ...scene, template: undefined })) } };
        for (const format of ['landscape', 'portrait'] as const) {
          if (engineCase && engineCase !== `${engine.toLowerCase()}-${format}`) continue;
          const outputLocation = join(directory, `native-${engine}-${format}.mp4`);
          const job = makeCancelSignal();
          const timeout = setTimeout(job.cancel, 45 * 60_000);
          try {
            await renderMotion({ bundlePath, state, files: inputs.files, format, outputLocation, cancelSignal: job.cancelSignal, profile: 'production' });
            await verifyMaster(outputLocation, format, AbortSignal.timeout(180_000), state.narrationSeconds ?? undefined);
            verifyNarration(outputLocation, state.narrationSeconds!);
            verifyOutro(outputLocation, 59.8);
            verifyMotionSamples(outputLocation);
            console.log(`Phase 9A verified full-resolution ${engine}-only ${format} with frame timestamps, continuous narration and moving footage.`);
          } finally { clearTimeout(timeout); }
        }
      }
    }
    return;
  }
  if (process.env.Y4_VERIFY_TYPOGRAPHY === '1') {
    await smokeTypography(window, page, directory, design, motionProject.id, Number(motionSmoke));
    return;
  }
  const batchDir = process.env.Y4_CATALOG_BATCH_DIR;
  if (batchDir) {
    await verifyCatalogBatch({ design, project: motionProject.id, revision: Number(motionSmoke),
      bundlePath: join(dirname(page), 'motion'), batchDir });
    return;
  }

  for (const format of ['landscape', 'portrait'] as const) {
    const request = JSON.stringify({ project: motionProject.id, revision: Number(motionSmoke), format });
    const result: { url: string } = await window.webContents.executeJavaScript(`window.studioDesign.renderProof(${request})`);
    const { path } = proofEngine.file(result.url.split('/').at(-1)!);
    verifyMotion(path, format === 'landscape' ? 768 : 432, format === 'landscape' ? 432 : 768, 3);
  }
  const { state, files, revalidate } = design.productionInputs(motionProject.id, Number(motionSmoke));
  const checkExport = (candidate: typeof state) => renderMotion({
    bundlePath: join(dirname(page), 'motion'), state: candidate, files, format: 'landscape',
    outputLocation: join(directory, 'invalid-production.mp4'), cancelSignal: makeCancelSignal().cancelSignal, profile: 'production',
  });
  for (const narrationSeconds of [38.6, 63]) {
    await assert.rejects(() => checkExport({ ...state, narrationSeconds }), /approve a 57.5–58 second take/);
  }
  const [firstScene, ...rest] = state.manifest.scenes;
  await assert.rejects(() => checkExport({
    ...state, manifest: { ...state.manifest, scenes: [{ ...firstScene, clips: [] }, ...rest] },
  }), /continuous approved moving footage/);
  await assert.rejects(() => checkExport({ ...state, draftPreview: true }), /Approve the current, complete design/);

  const outroProof = join(directory, 'motion-outro.mp4');
  const outroJob = makeCancelSignal();
  const outroTimeout = setTimeout(outroJob.cancel, 120_000);
  try {
    await renderMotion({ bundlePath: join(dirname(page), 'motion'), state, files, format: 'landscape',
      outputLocation: outroProof, cancelSignal: outroJob.cancelSignal, profile: 'outro-proof' });
    revalidate();
    verifyMotion(outroProof, 768, 432, 2, false);
    verifyOutro(outroProof, 1.8);
  } finally { clearTimeout(outroTimeout); }
  console.log('Phase 6 verified template gallery, persisted approval, both orientations, ordered footage, and encoded logo and closing typography in local H.264/AAC proofs');

  if (process.env.Y4_VERIFY_FULL_DESIGN === '1') {
    const job = makeCancelSignal();
    const timeout = setTimeout(job.cancel, 12 * 60_000);
    try {
      const outputLocation = join(directory, 'motion-full.mp4');
      await renderMotion({ bundlePath: join(dirname(page), 'motion'), state, files, format: 'landscape',
        outputLocation, cancelSignal: job.cancelSignal, profile: 'production' });
      revalidate();
      verifyMotion(outputLocation, 1920, 1080, 60);
      verifyOutro(outputLocation, 59.8);
      console.log('Phase 6 verified full local landscape composition at 1920 × 1080, exactly 1,800 frames at 30 FPS and 60 seconds');
    } finally { clearTimeout(timeout); }
  }

  const savedHyperFrames = design.save(motionProject.id, state.revision, { ...state.settings, template: hyperframesTemplate.id });
  const hyperframes = design.approve(motionProject.id, savedHyperFrames.revision);
  const hfInputs = design.productionInputs(motionProject.id, hyperframes.revision);
  for (const format of ['landscape', 'portrait'] as const) {
    const width = format === 'landscape' ? 768 : 432;
    const height = format === 'landscape' ? 432 : 768;
    const result = await design.renderProof(motionProject.id, hyperframes.revision, format);
    const { path } = proofEngine.file(result.url.split('/').at(-1)!);
    verifyMotion(path, width, height, 3);
    const stageHash = (at: string) => execFileSync('ffmpeg', ['-v', 'error', '-ss', at, '-i', path,
      '-vf', `crop=96:96:${Math.floor(width * 0.55)}:${Math.floor(height * 0.55)}`, '-an', '-frames:v', '1',
      '-threads', '1', '-f', 'md5', 'pipe:1'], { encoding: 'utf8', timeout: 9000 });
    assert.notEqual(stageHash('0.45'), stageHash('0.95'), 'HyperFrames rendered stationary footage');
    const hfOutro = join(directory, `hyperframes-outro-${format}.mp4`);
    const hfJob = makeCancelSignal();
    const hfTimeout = setTimeout(hfJob.cancel, 120_000);
    try {
      await renderMotion({ bundlePath: join(dirname(page), 'motion'), state: hfInputs.state, files: hfInputs.files,
        format, outputLocation: hfOutro, cancelSignal: hfJob.cancelSignal, profile: 'outro-proof' });
      hfInputs.revalidate();
      verifyMotion(hfOutro, width, height, 2, false);
      verifyOutro(hfOutro, 1.8);
    } finally { clearTimeout(hfTimeout); }
  }
  console.log('HyperFrames Interface Walkthrough rendered moving footage and the branded outro locally in both orientations at 30 FPS.');

  const timeline = await window.webContents.executeJavaScript(`window.studioTimeline.state('${motionProject.id}')`);
  const assign = (epoch: number, template: string | null) => window.webContents.executeJavaScript(
    `window.studioTimeline.change(${JSON.stringify({ project: motionProject.id, epoch, edit: { kind: 'design', scene: 1, template } })})`);
  const mixed = await assign(timeline.epoch, 'demo');
  assert.equal(mixed.content.scenes[1].template, 'demo');
  const history = (epoch: number, edit: 'undo' | 'redo') => window.webContents.executeJavaScript(
    `window.studioTimeline.change(${JSON.stringify({ project: motionProject.id, epoch, edit })})`);
  const undone = await history(mixed.epoch, 'undo');
  assert.equal(undone.content.scenes[1].template, undefined);
  const redone = await history(undone.epoch, 'redo');
  assert.equal(redone.content.scenes[1].template, 'demo');
  assert.deepEqual(redone.content.scenes[1].clips, timeline.content.scenes[1].clips);
  assert.equal(design.state(motionProject.id).approval, 'outdated');
  const mixedDesign = design.approve(motionProject.id, hyperframes.revision);
  const mixedInputs = design.productionInputs(motionProject.id, mixedDesign.revision);
  for (const format of ['landscape', 'portrait'] as const) {
    const outputLocation = join(directory, `mixed-${format}.mp4`);
    const job = makeCancelSignal();
    const timeout = setTimeout(job.cancel, 120_000);
    try {
      await renderMotion({ bundlePath: join(dirname(page), 'motion'), state: mixedInputs.state, files: mixedInputs.files,
        format, outputLocation, cancelSignal: job.cancelSignal, profile: 'proof', proofStart: redone.content.scenes[1].from - 45 });
      const width = format === 'landscape' ? 768 : 432;
      const height = format === 'landscape' ? 432 : 768;
      verifyMotion(outputLocation, width, height, 3);
      for (const at of ['1.433333', '1.533333']) {
        const pixels = execFileSync('ffmpeg', ['-v', 'error', '-ss', at, '-i', outputLocation,
          '-vf', `crop=96:96:${Math.floor(width * 0.52)}:${Math.floor(height * 0.52)},format=rgb24`,
          '-an', '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', 'pipe:1'], { timeout: 9000 });
        const distinct = new Set<number>();
        for (let i = 0; i < pixels.length; i += 3) distinct.add((pixels[i] << 16) + (pixels[i + 1] << 8) + pixels[i + 2]);
        assert.ok(distinct.size > 5, `Footage was missing near the engine cut at ${at}s in ${format}.`);
      }
    } finally { clearTimeout(timeout); }
  }
  console.log('Mixed HyperFrames and Remotion proofs crossed an actual scene boundary in both orientations, with exactly 90 frames and one AAC track.');

  const nativeFormat = process.env.Y4_VERIFY_PORTRAIT_MASTERS === '1' ? 'portrait' : 'landscape';
  if (process.env.Y4_VERIFY_DUAL_MASTERS === '1' || nativeFormat === 'portrait') {
    for (const [name, inputs] of [['mixed', mixedInputs], ['hyperframes', hfInputs]] as const) {
      const current = design.state(motionProject.id);
      const approved = name === 'mixed' ? current : design.approve(motionProject.id, current.revision);
      const checked = name === 'mixed' ? inputs : design.productionInputs(motionProject.id, approved.revision);
      const outputLocation = join(directory, `native-${name}.mp4`);
      const job = makeCancelSignal();
      const timeout = setTimeout(job.cancel, 15 * 60_000);
      try {
        await renderMotion({ bundlePath: join(dirname(page), 'motion'), ...checked, format: nativeFormat,
          outputLocation, cancelSignal: job.cancelSignal, profile: 'production' });
        checked.revalidate();
        verifyMotion(outputLocation, nativeFormat === 'portrait' ? 1080 : 1920, nativeFormat === 'portrait' ? 1920 : 1080, 60);
        verifyNarration(outputLocation, checked.state.narrationSeconds!);
        verifyOutro(outputLocation, 59.8);
        console.log(`Verified full-resolution ${name} ${nativeFormat} master at 60 seconds with 1,800 frames and a branded ending.`);
      } finally { clearTimeout(timeout); }
      if (name === 'mixed') {
        await assign(redone.epoch, null);
      }
    }
  } else {
    await assign(redone.epoch, null);
  }

  const capturePosters = !!process.env.Y4_TEMPLATE_THUMBNAILS_DIR;
  if (process.env.Y4_VERIFY_ACTIVE_CATALOG === '1' || capturePosters) {
    let revision = design.state(motionProject.id).revision;
    for (const entry of catalog.filter(({ id }) => capturePosters || (id !== 'demo' && id !== hyperframesTemplate.id))) {
      const configured = design.save(motionProject.id, revision, { ...(capturePosters ? defaultDesign : state.settings), template: entry.id });
      revision = design.approve(motionProject.id, configured.revision).revision;
      for (const format of ['landscape', 'portrait'] as const) {
        const result = await design.renderProof(motionProject.id, revision, format);
        const { path } = proofEngine.file(result.url.split('/').at(-1)!);
        verifyMotion(path, format === 'landscape' ? 768 : 432, format === 'landscape' ? 432 : 768, 3);
        captureThumbnail(path, entry.id, format);
      }
      console.log(`Verified local ${entry.engine} opening proofs in both orientations for ${entry.id} · ${entry.category}`);
    }
  }
}

async function smokeTypography(window: BrowserWindow, page: string, directory: string, design: DesignService,
  project: string, revision: number) {
  let timeline = await window.webContents.executeJavaScript(`window.studioTimeline.state('${project}')`);
  const edit = (operation: unknown) => window.webContents.executeJavaScript(
    `window.studioTimeline.change(${JSON.stringify({ project, epoch: timeline.epoch, edit: operation })})`);
  const custom = await window.webContents.executeJavaScript(`window.studioDesign.importFont({ authorized: true })`);
  assert.match(custom.id, /^custom-[a-f0-9]{32}$/);
  assert.equal(custom.extension, 'ttf');
  assert.ok(design.typographyFonts?.get(custom.id));
  const override = { design: 'journal-two-line-deck', font: 'poppins', pairing: custom.id,
    animation: 'rise-brisk', effect: 'clean-underline' };
  timeline = await edit({ kind: 'design', scene: 1, template: 'demo' });
  timeline = await edit({ kind: 'typography', scene: 1, typography: override });
  assert.deepEqual(timeline.previewScenes[1].typography, override);
  assert.equal(design.state(project).approval, 'outdated');
  timeline = await edit('undo');
  assert.equal(timeline.previewScenes[1].typography, undefined);
  timeline = await edit('redo');
  assert.deepEqual(timeline.previewScenes[1].typography, override);
  const current = design.state(project);
  assert.equal(current.manifest.title, 'Tiknoolajiyadda cusub iyo go’aamada amniga xogta');
  const typography = { design: 'signal-lead', font: custom.id, animation: 'slide-left-cascade', effect: 'glass-side-rule' };
  const configured = await window.webContents.executeJavaScript(`window.studioDesign.save(${JSON.stringify({
    project, revision, settings: { ...current.settings, template: hyperframesTemplate.id, typography },
  })})`);
  assert.deepEqual(design.state(project).settings.typography, typography);
  assert.notEqual(design.state(project).approval, 'approved');
  const galleryCards = await window.webContents.executeJavaScript(`
    (async () => {
      ${smokeNavigation}
      await tool('Design Studio');
      const wait = async (condition) => {
        for (let i = 0; i < 150; i++) {
          const found = condition();
          if (found) return found;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error('Typography gallery or local font did not become ready.');
      };
      (await wait(() => [...document.querySelectorAll('summary')].find((node) => node.textContent === 'Typography Studio'))).click();
      await wait(() => Array.from(document.fonts).some((face) => face.family === 'Y4-${custom.id}' && face.status === 'loaded'));
      return document.querySelectorAll('.typography-gallery .design-choice').length;
    })()
  `);
  assert.equal(galleryCards, 8);
  const approved = design.approve(project, configured.revision);
  const inputs = design.productionInputs(project, approved.revision);
  const captures = process.env.Y4_TYPOGRAPHY_PREVIEWS_DIR;
  if (captures) mkdirSync(resolve(captures), { recursive: true });
  for (const format of ['landscape', 'portrait'] as const) {
    const outputLocation = join(directory, `typography-${format}.mp4`);
    const job = makeCancelSignal();
    const timeout = setTimeout(job.cancel, 120_000);
    try {
      await renderMotion({ bundlePath: join(dirname(page), 'motion'), ...inputs, format, outputLocation,
        cancelSignal: job.cancelSignal, profile: 'proof', proofStart: timeline.previewScenes[1].from - 30, proofFrames: 60 });
      inputs.revalidate();
      verifyMotion(outputLocation, format === 'landscape' ? 768 : 432, format === 'landscape' ? 432 : 768, 2);
      if (captures) for (const [name, time] of [['HyperFrames', '0.65'], ['Remotion', '1.65']]) {
        execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-ss', time, '-i', outputLocation, '-an',
          '-frames:v', '1', '-threads', '1', resolve(captures, `${name}-${format}.png`)], { timeout: 9000 });
      }
    } finally { clearTimeout(timeout); }
  }
  const outro = join(directory, 'typography-outro.mp4');
  const outroJob = makeCancelSignal();
  const outroTimeout = setTimeout(outroJob.cancel, 120_000);
  try {
    await renderMotion({ bundlePath: join(dirname(page), 'motion'), ...inputs, format: 'portrait', outputLocation: outro,
      cancelSignal: outroJob.cancelSignal, profile: 'outro-proof' });
    verifyMotion(outro, 432, 768, 2, false);
    verifyOutro(outro, 1.8);
  } finally { clearTimeout(outroTimeout); }
  console.log('Phase 7C verified project and scene typography, approval invalidation, Undo/Redo, mixed-engine proofs in both orientations, and the portrait outro.');
}

function captureThumbnail(path: string, id: string, format: 'landscape' | 'portrait') {
  const destination = process.env.Y4_TEMPLATE_THUMBNAILS_DIR;
  if (!destination) return;
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-ss', '1', '-i', path, '-an', '-frames:v', '1',
    '-vf', 'scale=256:256:force_original_aspect_ratio=decrease:force_divisible_by=2', '-threads', '1',
    '-c:v', 'libwebp', '-quality', '76', join(destination, `${id}-${format}.webp`)], { timeout: 9000 });
}

function verifyMotion(path: string, width: number, height: number, seconds: number, expectAudio = true) {
  const output = execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_name,width,height,avg_frame_rate,nb_frames:format=duration', '-of', 'json', path], { encoding: 'utf8', timeout: 9000 });
  const { streams, format: metadata } = JSON.parse(output);
  const moving = streams.find((stream: { codec_name: string }) => stream.codec_name === 'h264');
  if (moving?.width !== width || moving.height !== height || moving.nb_frames !== String(seconds * 30) ||
      moving.avg_frame_rate !== '30/1' || Number(metadata.duration) !== seconds ||
      streams.filter((stream: { codec_name: string }) => stream.codec_name === 'aac').length !== (expectAudio ? 1 : 0)) {
    throw new Error('Unexpected rendered motion metadata: ' + JSON.stringify({ streams, metadata }));
  }
}

function verifyNarration(path: string, expectedSeconds: number) {
  const duration = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=duration', '-of', 'csv=p=0', path], { encoding: 'utf8', timeout: 9000 });
  assert.ok(Math.abs(Number(duration) - expectedSeconds) < .05 && Number(duration) <= 58,
    'The native master narration duration changed or overlaps the outro.');
  const audio = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-i', path, '-vn',
    '-af', 'silencedetect=noise=-45dB:d=0.04', '-f', 'null', '-'], { timeout: 20_000, encoding: 'utf8' });
  assert.equal(audio.status, 0, 'Could not analyze native master narration.');
  assert.doesNotMatch(audio.stderr, /silence_start:/, 'The continuous-tone narration fixture has a gap.');
}

function verifyMotionSamples(path: string) {
  const frame = (at: number) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', path,
    '-vf', 'scale=240:240,format=rgb24', '-an', '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', '-'],
  { timeout: 15_000 });
  for (const at of [0, 1, 29, 59.8]) {
    const pixels = frame(at);
    assert.equal(pixels.length, 240 * 240 * 3);
    const bright = pixels.filter((value) => value > 100).length;
    assert.ok(bright > pixels.length * .05, `Unexpected blank frame at ${at}s.`);
  }
  for (const at of [1, 29]) {
    const left = frame(at);
    const right = frame(at + .2);
    let variation = 0;
    for (let index = 0; index < left.length; index++) if (Math.abs(left[index] - right[index]) >= 10) variation++;
    assert.ok(variation > 150, `Synthetic moving footage is stationary near ${at}s.`);
  }
}

function verifyOutro(path: string, time: number) {
  const width = 480;
  const height = 270;
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(time), '-i', path,
    '-vf', `scale=${width}:${height},format=rgb24`, '-an', '-frames:v', '1', '-threads', '1',
    '-f', 'rawvideo', 'pipe:1'], { timeout: 9000 });
  let logo = 0;
  let lettering = 0;
  for (let y = 65; y < 213; y++) for (let x = 100; x < 380; x++) {
    const offset = (y * width + x) * 3;
    const [red, green, blue] = [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
    if (blue > 160 && green > 125 && red < 100) logo++;
    if (red < 85 && green < 85 && blue < 85) lettering++;
  }
  if (logo < 50 || lettering < 45) throw new Error('The encoded outro is missing its logo or closing typography.');
}
