import { createGeontfy, createReceiver, dispatch } from '../src/index.js';

const geo = createGeontfy({ precision: 6 });
const subscription = geo.subscribe('road-alerts', { lat: 12.9716, lon: 77.5946 });
const receiver = createReceiver();
const publication = geo.publish({
  id: 'demo-closure-1',
  topicId: 'road-alerts',
  position: { lat: 12.972, lon: 77.595 },
  radiusMeters: 1500,
  data: { title: 'Road closure nearby' },
});

const result = await dispatch(publication, {
  async publish(topic, event) {
    if (subscription.topics.includes(topic) && await receiver.accept(subscription, event)) {
      console.log(event.data);
    }
  },
});

console.log({ subscriptions: subscription.topics.length, publications: publication.topics.length, failed: result.failed.length });
