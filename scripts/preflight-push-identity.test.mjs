import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectLocalCommit,parseCommit} from './preflight-push-identity.mjs';

const email='267835237+Eun-si123@users.noreply.github.com';
const make=(message='feat: synthetic\n\nCo-authored-by: Network Reliability Agent <ai-assisted@users.noreply.github.com>')=>({author:{name:'Eun-si123',email},committer:{name:'Eun-si123',email},message});
test('valid owner directed Agent commit',()=>assert.deepEqual(inspectLocalCommit(make()),[]));
test('leaked profile name blocked even with no-reply mail',()=>assert.match(inspectLocalCommit({...make(),author:{name:'Private Example',email}}).join(','),/author:/));
test('unlinked agent requires Agent suffix',()=>assert.match(inspectLocalCommit(make('test\n\nCo-authored-by: Person <ai-assisted@users.noreply.github.com>')).join(','),/Agent/));
test('private trailer mail blocked and never emitted',()=>{const issues=inspectLocalCommit(make('test\n\nCo-authored-by: Test Agent <private@example.com>')); assert.ok(issues.length);assert.ok(!issues.join('').includes('private@example.com'));});
test('missing co-author blocked for owner-directed Agent work',()=>assert.ok(inspectLocalCommit(make('test')).length));
test('Git must recognize distinct Agent credit in the final trailer block',()=>{
  const codex='Co-authored-by: Codex Agent <ai-assisted@users.noreply.github.com>';
  const june='Co-authored-by: June Agent <ai-assisted@users.noreply.github.com>';
  assert.deepEqual(inspectLocalCommit(make('test\n\n'+codex+'\n'+june)),[]);
  assert.match(inspectLocalCommit(make('test\n\n'+codex+'\n\nBody paragraph')).join(','),/missing distinct Agent/);
  assert.match(inspectLocalCommit(make('test\n\n'+codex+'\n\n'+june)).join(','),/outside the Git trailer block/);
  assert.match(inspectLocalCommit(make('test\n\nCo-authored-by: Private Agent <private@example.com>\n\n'+june)).join(','),/non-no-reply/);
});
test('independent contributor must not be rewritten as owner by this mode',()=>assert.ok(inspectLocalCommit({...make(),author:{name:'Independent',email:'public@example.com'}}).length));
test('parse exact Git metadata records',()=>assert.deepEqual(parseCommit('Eun-si123\0'+email+'\0Eun-si123\0'+email+'\0feat: test\n'),{author:{name:'Eun-si123',email},committer:{name:'Eun-si123',email},message:'feat: test\n'}));

test('vendor Claude coauthor is permitted only alongside required Agent credit',()=>{
  const vendor='Co-authored-by: Claude Sonnet 5.5 <noreply@anthropic.com>';
  assert.deepEqual(inspectLocalCommit(make(make().message+'\n'+vendor)),[]);
  assert.match(inspectLocalCommit(make('test\n\n'+vendor)).join(','),/missing distinct Agent/);
  for(const trailer of ['Co-authored-by: Claude <private@example.com>','Co-authored-by: Human <noreply@anthropic.com>','Signed-off-by: Claude <noreply@anthropic.com>','Co-authored-by: Claude <noreply@anthropic.com.evil>']){
    assert.ok(inspectLocalCommit(make(make().message+'\n'+trailer)).length);
  }
});


test('CLI checks a long real commit range, including its last identity and ancestor', async t=>{
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {fileURLToPath}=await import('node:url');
  const {spawnSync}=await import('node:child_process');
  const root=mkdtempSync(join(tmpdir(),'teamforge-identity-range-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
    GIT_AUTHOR_NAME:'Eun-si123',GIT_AUTHOR_EMAIL:email,GIT_COMMITTER_NAME:'Eun-si123',GIT_COMMITTER_EMAIL:email};
  const git=(...args)=>{
    const r=spawnSync('git',args,{cwd:root,env,encoding:'utf8',timeout:10000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();
  };
  git('init','--quiet');git('-c','commit.gpgsign=false','commit','--quiet','--allow-empty','-m','fixture base');
  const base=git('rev-parse','HEAD'), tree=git('rev-parse','HEAD^{tree}');
  const unrelated=git('commit-tree',tree,'-m','unrelated base');
  let head=base;
  for(let i=0;i<251;i++) head=git('commit-tree',tree,'-p',head,'-m',make().message);
  git('update-ref','HEAD',head);
  const entry=fileURLToPath(new URL('./preflight-push-identity.mjs',import.meta.url));
  const run=ref=>spawnSync(process.execPath,[entry,'--base',ref],{cwd:root,env,encoding:'utf8',timeout:30000});
  assert.equal(git('rev-list','--count',base+'..HEAD'),'251');
  let r=run(base);assert.ifError(r.error);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/passed for 251 local/);
  const validTip=head;
  const splitCredit=git('commit-tree',tree,'-p',validTip,'-m','split credit fixture','-m','Co-authored-by: Codex Agent <ai-assisted@users.noreply.github.com>','-m','Co-authored-by: June Agent <ai-assisted@users.noreply.github.com>');
  git('update-ref','HEAD',splitCredit);
  r=run(base);assert.ifError(r.error);assert.equal(r.status,1);assert.match(r.stderr,/outside the Git trailer block/);
  git('update-ref','HEAD',validTip);
  head=git('commit-tree',tree,'-p',head,'-m','missing coauthor fixture');
  git('update-ref','HEAD',head);
  r=run(base);assert.ifError(r.error);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/missing distinct Agent co-author/);assert.ok(r.stderr.includes(head.slice(0,12)));assert.equal(r.stdout,'');
  r=run(unrelated);assert.ifError(r.error);assert.equal(r.status,2);assert.match(r.stderr,/complete safe commit range/);assert.equal(r.stdout,'');
  // Damage only this disposable repository: the parent must exist to audit the range.
  rmSync(join(root,'.git','objects',validTip.slice(0,2),validTip.slice(2)));
  r=run(base);assert.ifError(r.error);assert.equal(r.status,2);assert.match(r.stderr,/complete safe commit range/);assert.equal(r.stdout,'');
});
