use crate::config::IVergeLandingProxy;
use clash_verge_logging::{Type, logging};
use serde_yaml_ng::{Mapping, Value};
use std::collections::{HashMap, HashSet};

// built-in proxies docs: https://wiki.metacubex.one/config/proxies/built-in
const BUILTIN_POLICIES: &[&str] = &[
    "DIRECT",
    "REJECT",
    "REJECT-DROP",
    "PASS",
    "PASS-RULE",
    "COMPATIBLE",
    "GLOBAL",
];

enum Position<'a> {
    First,
    After(&'a str),
    Last,
}

struct Landing<'a> {
    proxy: Mapping,
    name: String,
    /// Groups reachable from the relay; listing the landing proxy there could route it through itself.
    relay_groups: HashSet<String>,
    position: Position<'a>,
}

fn position_of(item: &IVergeLandingProxy) -> Position<'_> {
    match item.position.as_deref() {
        Some("first") => Position::First,
        Some("after") => item
            .position_after
            .as_deref()
            .map(str::trim)
            .filter(|target| !target.is_empty())
            .map_or(Position::Last, Position::After),
        _ => Position::Last,
    }
}

fn proxy_name(value: &Value) -> Option<&str> {
    match value {
        Value::Mapping(map) => map.get("name").and_then(Value::as_str),
        Value::String(name) => Some(name.as_str()),
        _ => None,
    }
}

/// Moves `index` past landing proxies already placed there so that their saved order is kept.
fn skip_landing_run(seq: &[Value], mut index: usize, placed: &HashSet<String>) -> usize {
    while seq
        .get(index)
        .and_then(proxy_name)
        .is_some_and(|name| placed.contains(name))
    {
        index += 1;
    }
    index
}

fn parse_landing_proxy(item: &IVergeLandingProxy, name: &str, relay: &str) -> Option<Mapping> {
    let fields = match serde_yaml_ng::from_str::<Value>(&item.params) {
        Ok(Value::Mapping(fields)) => fields,
        Ok(_) => {
            logging!(
                warn,
                Type::Config,
                "landing proxy '{name}' skipped: params must be a YAML mapping"
            );
            return None;
        }
        Err(err) => {
            logging!(
                warn,
                Type::Config,
                "landing proxy '{name}' skipped: invalid params: {err}"
            );
            return None;
        }
    };
    if !fields
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|kind| !kind.trim().is_empty())
    {
        logging!(warn, Type::Config, "landing proxy '{name}' skipped: params lack a type");
        return None;
    }

    let mut proxy = Mapping::new();
    proxy.insert("name".into(), name.into());
    for (key, value) in fields {
        if !matches!(key.as_str(), Some("name" | "dialer-proxy")) {
            proxy.insert(key, value);
        }
    }
    proxy.insert("dialer-proxy".into(), relay.into());
    Some(proxy)
}

fn relay_closure(relay: &str, group_members: &HashMap<String, Vec<String>>) -> HashSet<String> {
    let mut closure = HashSet::new();
    let mut pending = vec![relay.to_owned()];
    while let Some(name) = pending.pop() {
        if let Some(members) = group_members.get(&name)
            && closure.insert(name)
        {
            pending.extend(members.iter().cloned());
        }
    }
    closure
}

/// A selector that can list proxies and does not already pick up every proxy by itself.
fn accepts_landing(group: &Mapping) -> bool {
    let is_select = group
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind.eq_ignore_ascii_case("select"));
    let includes_all = ["include-all", "include-all-proxies"]
        .iter()
        .any(|key| group.get(*key).and_then(Value::as_bool) == Some(true));
    if !is_select || includes_all {
        return false;
    }
    let uses_provider = group
        .get("use")
        .and_then(Value::as_sequence)
        .is_some_and(|uses| !uses.is_empty());
    let lists_outbound = group
        .get("proxies")
        .and_then(Value::as_sequence)
        .is_some_and(|proxies| {
            proxies
                .iter()
                .filter_map(Value::as_str)
                .any(|name| !BUILTIN_POLICIES.contains(&name))
        });
    uses_provider || lists_outbound
}

fn collect_group_members(config: &Mapping) -> HashMap<String, Vec<String>> {
    config
        .get("proxy-groups")
        .and_then(Value::as_sequence)
        .map_or_default(|seq| {
            seq.iter()
                .filter_map(Value::as_mapping)
                .filter_map(|group| {
                    let name = group.get("name").and_then(Value::as_str)?;
                    let members: Vec<String> =
                        group
                            .get("proxies")
                            .and_then(Value::as_sequence)
                            .map_or_default(|proxies| {
                                proxies.iter().filter_map(Value::as_str).map(str::to_owned).collect()
                            });
                    Some((name.to_owned(), members))
                })
                .collect()
        })
}

fn collect_landings<'a>(config: &Mapping, landing_proxies: &'a [IVergeLandingProxy]) -> Vec<Landing<'a>> {
    let proxy_names: HashSet<String> = config
        .get("proxies")
        .and_then(Value::as_sequence)
        .map_or_default(|seq| seq.iter().filter_map(proxy_name).map(str::to_owned).collect());
    let group_members = collect_group_members(config);
    // Provider nodes are only known to the core, so a relay that names one cannot be checked here.
    let has_providers = config
        .get("proxy-providers")
        .and_then(Value::as_mapping)
        .is_some_and(|providers| !providers.is_empty());

    let mut taken: HashSet<String> = group_members.keys().cloned().collect();
    taken.extend(proxy_names.iter().cloned());
    taken.extend(BUILTIN_POLICIES.iter().map(|name| (*name).to_owned()));

    let mut landings = Vec::new();
    for item in landing_proxies {
        let name = item.name.trim();
        let relay = item.relay.trim();
        if name.is_empty() || taken.contains(name) {
            logging!(
                warn,
                Type::Config,
                "landing proxy '{name}' skipped: empty or duplicate name"
            );
            continue;
        }
        if relay.is_empty() || !(proxy_names.contains(relay) || group_members.contains_key(relay) || has_providers) {
            logging!(
                warn,
                Type::Config,
                "landing proxy '{name}' skipped: relay '{relay}' is not in this profile"
            );
            continue;
        }
        let Some(proxy) = parse_landing_proxy(item, name, relay) else {
            continue;
        };
        taken.insert(name.to_owned());
        landings.push(Landing {
            proxy,
            name: name.to_owned(),
            relay_groups: relay_closure(relay, &group_members),
            position: position_of(item),
        });
    }
    landings
}

fn place_in_proxies(proxies: &mut Vec<Value>, landings: &[Landing<'_>]) {
    let mut placed = HashSet::new();
    for landing in landings {
        let index = match landing.position {
            Position::First => skip_landing_run(proxies, 0, &placed),
            Position::After(target) => proxies
                .iter()
                .position(|proxy| proxy_name(proxy) == Some(target))
                .map_or_else(|| proxies.len(), |index| skip_landing_run(proxies, index + 1, &placed)),
            Position::Last => proxies.len(),
        };
        proxies.insert(index, Value::Mapping(landing.proxy.clone()));
        placed.insert(landing.name.clone());
    }
}

fn place_in_group(members: &mut Vec<Value>, group_name: &str, is_main: bool, landings: &[Landing<'_>]) {
    let mut placed = HashSet::new();
    for landing in landings
        .iter()
        .filter(|landing| !landing.relay_groups.contains(group_name))
    {
        if members
            .iter()
            .any(|member| member.as_str() == Some(landing.name.as_str()))
        {
            continue;
        }
        let index = match landing.position {
            Position::First if is_main => skip_landing_run(members, 0, &placed),
            Position::After(target) => members
                .iter()
                .position(|member| member.as_str() == Some(target))
                .map_or_else(|| members.len(), |index| skip_landing_run(members, index + 1, &placed)),
            _ => members.len(),
        };
        members.insert(index, Value::from(landing.name.as_str()));
        placed.insert(landing.name.clone());
    }
}

/// Adds landing proxies dialed through their relay and lists them in every eligible selector.
///
/// `first` only reorders the profile's main selector and `GLOBAL`; `after` applies wherever the target is listed.
pub fn use_landing_proxies(mut config: Mapping, landing_proxies: &[IVergeLandingProxy]) -> Mapping {
    let landings = collect_landings(&config, landing_proxies);
    if landings.is_empty() {
        return config;
    }

    let proxies_key = Value::from("proxies");
    match config.get_mut(&proxies_key) {
        Some(Value::Sequence(proxies)) => place_in_proxies(proxies, &landings),
        _ => {
            let mut proxies = Vec::new();
            place_in_proxies(&mut proxies, &landings);
            config.insert(proxies_key.clone(), Value::Sequence(proxies));
        }
    }

    let Some(Value::Sequence(groups)) = config.get_mut("proxy-groups") else {
        return config;
    };
    let main_group = groups
        .iter()
        .filter_map(Value::as_mapping)
        .find(|group| accepts_landing(group) && group.get("name").and_then(Value::as_str) != Some("GLOBAL"))
        .and_then(|group| group.get("name"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    for group in groups.iter_mut().filter_map(Value::as_mapping_mut) {
        if !accepts_landing(group) {
            continue;
        }
        let Some(group_name) = group.get("name").and_then(Value::as_str).map(str::to_owned) else {
            continue;
        };
        let is_main = group_name == "GLOBAL" || main_group.as_deref() == Some(group_name.as_str());
        match group.get_mut(&proxies_key) {
            Some(Value::Sequence(members)) => place_in_group(members, &group_name, is_main, &landings),
            _ => {
                let mut members = Vec::new();
                place_in_group(&mut members, &group_name, is_main, &landings);
                group.insert(proxies_key.clone(), Value::Sequence(members));
            }
        }
    }

    config
}

#[cfg(test)]
#[allow(clippy::expect_used, reason = "tests assert by panicking")]
mod tests {
    use super::{IVergeLandingProxy, Mapping, Value, proxy_name, use_landing_proxies};

    fn landing(name: &str, relay: &str, position: Option<&str>, after: Option<&str>) -> IVergeLandingProxy {
        IVergeLandingProxy {
            uid: name.into(),
            name: name.into(),
            relay: relay.into(),
            position: position.map(Into::into),
            position_after: after.map(Into::into),
            params: "type: socks5\nserver: 1.2.3.4\nport: 1080\nname: ignored\n".into(),
        }
    }

    fn config() -> Mapping {
        serde_yaml_ng::from_str(
            r"
proxies:
  - { name: HK, type: ss }
  - { name: US, type: ss }
proxy-groups:
  - { name: Main, type: select, proxies: [Auto, HK, US] }
  - { name: Auto, type: url-test, proxies: [HK, US] }
  - { name: Media, type: select, proxies: [Main, HK, US] }
  - { name: Block, type: select, proxies: [REJECT, DIRECT] }
  - { name: All, type: select, include-all: true }
",
        )
        .expect("valid yaml")
    }

    fn names(config: &Mapping, group: Option<&str>) -> Vec<String> {
        let seq = match group {
            None => config.get("proxies"),
            Some(group) => config
                .get("proxy-groups")
                .and_then(Value::as_sequence)
                .and_then(|groups| {
                    groups
                        .iter()
                        .find(|item| item.get("name").and_then(Value::as_str) == Some(group))
                })
                .and_then(|group| group.get("proxies")),
        };
        seq.and_then(Value::as_sequence)
            .map_or_default(|seq| seq.iter().filter_map(proxy_name).map(str::to_owned).collect())
    }

    #[test]
    fn landing_proxy_dials_through_its_relay_and_joins_selectors() {
        let config = use_landing_proxies(config(), &[landing("Home", "US", None, None)]);

        assert_eq!(names(&config, None), ["HK", "US", "Home"]);
        let home = config
            .get("proxies")
            .and_then(Value::as_sequence)
            .and_then(|seq| seq.last())
            .expect("landing proxy");
        assert_eq!(home.get("dialer-proxy").and_then(Value::as_str), Some("US"));
        assert_eq!(names(&config, Some("Main")), ["Auto", "HK", "US", "Home"]);
        assert_eq!(names(&config, Some("Media")), ["Main", "HK", "US", "Home"]);
        assert_eq!(names(&config, Some("Auto")), ["HK", "US"]);
        assert_eq!(names(&config, Some("Block")), ["REJECT", "DIRECT"]);
        assert!(names(&config, Some("All")).is_empty());
    }

    #[test]
    fn first_and_after_positions() {
        let config = use_landing_proxies(
            config(),
            &[
                landing("Top", "HK", Some("first"), None),
                landing("A", "HK", Some("after"), Some("HK")),
                landing("B", "HK", Some("after"), Some("HK")),
            ],
        );

        assert_eq!(names(&config, None), ["Top", "HK", "A", "B", "US"]);
        assert_eq!(names(&config, Some("Main")), ["Top", "Auto", "HK", "A", "B", "US"]);
        assert_eq!(names(&config, Some("Media")), ["Main", "HK", "A", "B", "US", "Top"]);
    }

    #[test]
    fn relay_groups_unknown_relays_and_duplicate_names_are_respected() {
        let config = use_landing_proxies(
            config(),
            &[
                landing("Home", "Main", None, None),
                landing("Lost", "JP", None, None),
                landing("HK", "US", None, None),
            ],
        );

        assert_eq!(names(&config, None), ["HK", "US", "Home"]);
        assert_eq!(names(&config, Some("Main")), ["Auto", "HK", "US"]);
        assert_eq!(names(&config, Some("Media")), ["Main", "HK", "US", "Home"]);
    }
}
