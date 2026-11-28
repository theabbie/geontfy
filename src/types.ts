export interface Position {
  lat: number;
  lon: number;
}

export type Coordinate = readonly [number, number];
export type Ring = readonly Coordinate[];
export interface Polygon {
  type: 'Polygon';
  coordinates: readonly Ring[];
}
export interface MultiPolygon {
  type: 'MultiPolygon';
  coordinates: readonly (readonly Ring[])[];
}
export type Boundary = Polygon | MultiPolygon;
export interface Circle {
  type: 'Circle';
  center: Position;
  radiusMeters: number;
}
export type Region = Circle | Boundary;
export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}
export interface CoverOptions {
  precision?: number;
  maxCells?: number;
  maxVisited?: number;
}
export type RoutingMode = 'publisher-region' | 'subscriber-region';
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface GeoEvent<T extends JsonValue = JsonValue> {
  protocol: 'geontfy/1';
  namespace: string;
  precision: number;
  mode: RoutingMode;
  id: string;
  topicId: string;
  position: Position;
  radiusMeters: number;
  data: T;
}
export interface SubscriptionPlan {
  namespace: string;
  precision: number;
  mode: RoutingMode;
  topicId: string;
  target: Position | Region;
  cells: readonly string[];
  topics: readonly string[];
}
export interface PublicationPlan<T extends JsonValue = JsonValue> {
  cells: readonly string[];
  topics: readonly string[];
  event: GeoEvent<T>;
}
export interface PublishInput<T extends JsonValue = JsonValue> {
  id: string;
  topicId: string;
  position: Position;
  radiusMeters?: number;
  data: T;
}
export interface BoundaryProvider {
  lookup(osmId: string): Promise<Boundary>;
}
