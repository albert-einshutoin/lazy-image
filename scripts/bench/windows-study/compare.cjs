'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { readCorpusManifest, verifyCorpusManifest, sha256 } = require('../../../test/helpers/benchmark-corpus');
const { prepareReference } = require('../../../test/benchmarks/quality-matched.bench');
const sharp = require('sharp');

async function main() {
  const corpus = verifyCorpusManifest(readCorpusManifest('test/benchmarks/corpus/release-manifest.json'));
  const classes = ['photo', 'ui', 'illustration', 'alpha'];
  const cases = classes.map(k => corpus.entries.find(e => e.category === k && !e.expectations.expectedError));
  const inputs = [];
  for (const entry of cases) {
    const png = await prepareReference(entry);
    const {data, info} = await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true});
    inputs.push({name:entry.id, input:sha256(png), data, width:info.width, height:info.height});
  }
  const report = {cpu:require('os').cpus()[0].model, sha:process.env.GITHUB_SHA, rows:[]};
  const variants = [[4,4],[4,1],[6,4],[6,1],[7,1],[8,1]];
  for (let round=0; round<5; round++) {
    for (const {name,input,width,height,data} of inputs) {
      for (let i=0; i<variants.length; i++) {
        const [speed,threads] = variants[(i+round)%variants.length];
        for (const exe of round%2 ? process.argv.slice(2).reverse() : process.argv.slice(2)) {
          const value = execFileSync(exe,[width,height,speed,threads],{input:data});
          const ms = value.readDoubleLE(0);
          if (!(ms>0 && Number.isFinite(ms) && value.length>8)) throw Error('invalid sample');
          report.rows.push({name,input,exe,speed,threads,round,ms,bytes:value.length-8,sha256:sha256(value.subarray(8))});
        }
      }
    }
    fs.writeFileSync('study.json', JSON.stringify(report));
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
