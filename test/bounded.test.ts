import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circle, classifyCell, coverBoundedCircle, createBoundedGeontfy, decodeGeohash, encodeGeohash, matchesSubscription } from '../src/index.js';

test('bounded circles preserve coverage, disjointness, area and reach limits across sizes and locations', () => {
  for (const center of [{lat:12.9716,lon:77.5946},{lat:0,lon:179.999},{lat:70,lon:-179.99},{lat:-35,lon:140}]) {
    for (const radius of [100,1500,10000]) {
      const cover = coverBoundedCircle(circle(center,radius));
      assert.ok(cover.spillRatio <= .2);
      assert.ok(cover.cells.length <= 512);
      for (const hash of cover.cells) {
        assert.equal(classifyCell(circle(center,radius*1.25),decodeGeohash(hash)),'inside');
        assert.equal(cover.cells.filter(other=>hash.startsWith(other)).length,1);
      }
      for (let angle=0;angle<360;angle+=7) {
        const bearing=angle*Math.PI/180, arc=radius*.999/6371008.8, lat=center.lat*Math.PI/180, lon=center.lon*Math.PI/180;
        const p=Math.asin(Math.sin(lat)*Math.cos(arc)+Math.cos(lat)*Math.sin(arc)*Math.cos(bearing));
        const l=lon+Math.atan2(Math.sin(bearing)*Math.sin(arc)*Math.cos(lat),Math.cos(arc)-Math.sin(lat)*Math.sin(p));
        const hash=encodeGeohash({lat:p*180/Math.PI,lon:((l*180/Math.PI+540)%360)-180},9);
        assert.equal(cover.cells.filter(cell=>hash.startsWith(cell)).length,1);
      }
    }
  }
});

test('merging reduces topics and tighter precision is used for small radii', () => {
  const center={lat:12.9716,lon:77.5946};
  const large=coverBoundedCircle(circle(center,10000));
  assert.ok(large.cells.length < large.baselineCells * .6);
  assert.ok(large.cells.length < large.baselineCells);
  assert.ok(coverBoundedCircle(circle(center,100)).usedPrecision > 6);
  assert.deepEqual(coverBoundedCircle(circle(center,10000)),large);
});

test('infeasible bounds fail explicitly instead of truncating or silently relaxing them', () => {
  const region=circle({lat:12.9716,lon:77.5946},100);
  for (const options of [{precision:6},{maxCells:1},{maxSpillRatio:-1},{maxOvershootRatio:NaN}]) assert.throws(()=>coverBoundedCircle(region,options));
  assert.throws(()=>coverBoundedCircle(circle(region.center,0)));
});

test('bounded routing uses ten ancestors and preserves exact-radius filtering', () => {
  const geo=createBoundedGeontfy();
  const position={lat:12.9716,lon:77.5946};
  const plan=geo.publish({id:'bounded',topicId:'roads',position,radiusMeters:1500,data:null});
  const sub=geo.subscribe('roads',position);
  assert.equal(sub.topics.length,10);
  assert.equal(sub.topics.filter(topic=>plan.topics.includes(topic)).length,1);
  assert.equal(matchesSubscription(sub,plan.event),true);
  assert.equal(matchesSubscription(geo.subscribe('roads',{lat:13,lon:77.6}),plan.event),false);
  assert.equal(plan.event.radiusMeters,1500);
});
