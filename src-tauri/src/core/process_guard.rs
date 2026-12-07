//! Ties spawned runtime processes to the lifetime of the InferHearth process.
//!
//! Explicit shutdown (`ProcessManager::shutdown_all`) is only as reliable as the code path
//! that calls it: a panic, a developer pressing Ctrl+C on `tauri dev`, the dev file watcher
//! restarting the binary, or Task Manager all kill the app without running our cleanup.
//! On Windows we therefore assign every llama-server child to a job object with
//! `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. The job handle lives for the whole app process, so
//! when the app dies for any reason the OS terminates every service it started.

#[cfg(windows)]
mod platform {
    use std::ffi::c_void;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };

    fn configure(handle: HANDLE, kill_on_close: bool) -> bool {
        unsafe {
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = if kill_on_close {
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            } else {
                0
            };
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ) != 0
        }
    }

    pub struct Job {
        handle: HANDLE,
    }

    // Job handles are kernel objects with no thread affinity; they are safe to share.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn create() -> Option<Job> {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                if !configure(handle, true) {
                    CloseHandle(handle);
                    return None;
                }
                Some(Job { handle })
            }
        }

        /// Turn `KILL_ON_JOB_CLOSE` off so services can outlive a graceful app exit.
        pub fn set_kill_on_close(&self, enabled: bool) -> Result<(), String> {
            if configure(self.handle, enabled) {
                Ok(())
            } else {
                Err("Unable to update the service job object.".to_string())
            }
        }

        pub fn attach(&self, pid: u32) -> Result<(), String> {
            unsafe {
                let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
                if process.is_null() {
                    return Err(format!("Unable to open service process {pid}."));
                }
                let assigned = AssignProcessToJobObject(self.handle, process);
                CloseHandle(process);
                if assigned == 0 {
                    return Err(format!(
                        "Unable to assign service process {pid} to the job object."
                    ));
                }
            }
            Ok(())
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.handle);
            }
        }
    }

    /// The app-wide job. It is intentionally never dropped: the OS closes the handle when the
    /// process ends, which is exactly when attached services must be terminated.
    static JOB: OnceLock<Option<Job>> = OnceLock::new();

    pub fn attach(pid: u32) -> Result<(), String> {
        match JOB.get_or_init(Job::create) {
            Some(job) => job.attach(pid),
            None => Err("Unable to create the service job object.".to_string()),
        }
    }

    pub fn keep_services_on_exit() -> Result<(), String> {
        match JOB.get() {
            Some(Some(job)) => job.set_kill_on_close(false),
            _ => Ok(()),
        }
    }
}

#[cfg(not(windows))]
mod platform {
    /// Elsewhere the app still stops services explicitly on exit. A leaked process is caught by
    /// the startup orphan sweep, which matches on the `inferhearth-` deployment alias.
    pub fn attach(_pid: u32) -> Result<(), String> {
        Ok(())
    }

    pub fn keep_services_on_exit() -> Result<(), String> {
        Ok(())
    }
}

/// Make the OS terminate `pid` when this app process exits, even on a crash or force kill.
pub fn attach(pid: u32) -> Result<(), String> {
    platform::attach(pid)
}

/// Honour `stop_services_on_exit = false`: services survive a graceful app exit. A crash or
/// force kill still terminates them, which is the safer default.
pub fn keep_services_on_exit() -> Result<(), String> {
    platform::keep_services_on_exit()
}

#[cfg(all(test, windows))]
mod tests {
    use std::process::{Command, Stdio};
    use std::thread;
    use std::time::{Duration, Instant};

    /// Closing the job handle must terminate every process assigned to it. This is the
    /// guarantee that keeps llama-server from outliving a crashed or force-killed app.
    #[test]
    fn closing_the_job_terminates_attached_services() {
        let job = super::platform::Job::create().expect("create job object");
        let mut child = Command::new("cmd")
            .args(["/C", "ping -n 60 127.0.0.1 > NUL"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn probe process");
        job.attach(child.id()).expect("assign probe to job");

        drop(job);

        let deadline = Instant::now() + Duration::from_secs(10);
        let mut exited = false;
        while Instant::now() < deadline {
            if let Ok(Some(_)) = child.try_wait() {
                exited = true;
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        if !exited {
            let _ = child.kill();
        }
        let _ = child.wait();
        assert!(exited, "the probe process survived closing the job object");
    }

    /// `stop_services_on_exit = false` clears the flag so a graceful exit leaves services alone.
    #[test]
    fn clearing_kill_on_close_lets_services_survive() {
        let job = super::platform::Job::create().expect("create job object");
        let mut child = Command::new("cmd")
            .args(["/C", "ping -n 60 127.0.0.1 > NUL"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn probe process");
        job.attach(child.id()).expect("assign probe to job");
        job.set_kill_on_close(false).expect("clear kill-on-close");

        drop(job);

        thread::sleep(Duration::from_millis(500));
        let running = child.try_wait().expect("poll probe").is_none();
        let _ = child.kill();
        let _ = child.wait();
        assert!(
            running,
            "the probe process was terminated even though kill-on-close was disabled"
        );
    }
}
