use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct ChatManager {
    cancellations: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl ChatManager {
    pub fn begin(&self, deployment_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        self.cancellations
            .lock()
            .unwrap()
            .insert(deployment_id.to_string(), flag.clone());
        flag
    }

    pub fn cancel(&self, deployment_id: &str) -> bool {
        self.cancellations
            .lock()
            .unwrap()
            .get(deployment_id)
            .map(|flag| {
                flag.store(true, Ordering::SeqCst);
                true
            })
            .unwrap_or(false)
    }

    pub fn finish(&self, deployment_id: &str, flag: &Arc<AtomicBool>) {
        let mut map = self.cancellations.lock().unwrap();
        if let Some(current) = map.get(deployment_id) {
            if Arc::ptr_eq(current, flag) {
                map.remove(deployment_id);
            }
        }
    }

    pub fn is_active(&self, deployment_id: &str) -> bool {
        self.cancellations
            .lock()
            .unwrap()
            .contains_key(deployment_id)
    }
}
