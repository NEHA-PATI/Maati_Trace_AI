import { boundaryIndexClient, farmRegistryClient } from "@/shared/api/serviceClients";

export function getFarm(farmId) {
  return farmRegistryClient.request(`/v1/farms/${farmId}`);
}

export function getFarms(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  });
  const query = search.toString();
  return farmRegistryClient.request(`/v1/farms${query ? `?${query}` : ""}`);
}

export function registerFarm(payload) {
  return farmRegistryClient.request("/v1/farms/register", {
    method: "POST",
    body: payload,
  });
}

export function getFarmsByFarmer(farmerId) {
  return farmRegistryClient.request(`/v1/farmers/${farmerId}/farms`);
}

export function deleteFarm(farmId) {
  return farmRegistryClient.request(`/v1/farms/${farmId}`, { method: "DELETE" });
}

export function restoreFarm(farmId) {
  return farmRegistryClient.request(`/v1/farms/${farmId}/restore`, { method: "PATCH" });
}

export function previewH3(payload) {
  return boundaryIndexClient.request("/v1/h3/preview", {
    method: "POST",
    body: payload,
  });
}

