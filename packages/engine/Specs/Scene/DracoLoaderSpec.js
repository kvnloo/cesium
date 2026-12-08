import { RuntimeError } from "@cesium/core";
import { DracoLoader, TaskProcessor } from "../../index.js";

describe("Scene/DracoLoader", function () {
  let savedDecoderTaskProcessor;
  let savedTaskProcessorReady;
  let savedError;
  let savedDecodeQueue;

  beforeEach(function () {
    savedDecoderTaskProcessor = DracoLoader._decoderTaskProcessor;
    savedTaskProcessorReady = DracoLoader._taskProcessorReady;
    savedError = DracoLoader._error;
    savedDecodeQueue = DracoLoader._decodeQueue;

    DracoLoader._decoderTaskProcessor = undefined;
    DracoLoader._taskProcessorReady = false;
    DracoLoader._error = undefined;
    DracoLoader._decodeQueue = [];
  });

  afterEach(function () {
    DracoLoader._decoderTaskProcessor = savedDecoderTaskProcessor;
    DracoLoader._taskProcessorReady = savedTaskProcessorReady;
    DracoLoader._error = savedError;
    DracoLoader._decodeQueue = savedDecodeQueue;
  });

  function createDeferred() {
    const deferred = {};
    deferred.promise = new Promise(function (resolve, reject) {
      deferred.resolve = resolve;
      deferred.reject = reject;
    });
    return deferred;
  }

  function flush() {
    return new Promise(function (resolve) {
      setTimeout(resolve, 0);
    });
  }

  function createDecodeOptions() {
    return {
      array: new Uint8Array(4),
    };
  }

  // Simulates a task processor that runs one task at a time
  function spyOnScheduleTask() {
    const tasks = [];
    let activeTasks = 0;
    const scheduleTask = spyOn(
      TaskProcessor.prototype,
      "scheduleTask",
    ).and.callFake(function (parameters, transferableObjects) {
      if (activeTasks >= 1) {
        return undefined;
      }

      ++activeTasks;
      const deferred = createDeferred();
      deferred.args = [parameters, transferableObjects];
      tasks.push(deferred);
      return deferred.promise.finally(function () {
        --activeTasks;
      });
    });

    return { scheduleTask, tasks };
  }

  it("starts queued decodes in order as running decodes settle", async function () {
    spyOn(TaskProcessor.prototype, "initWebAssemblyModule").and.returnValue(
      Promise.resolve(true),
    );
    const { tasks } = spyOnScheduleTask();

    const options0 = createDecodeOptions();
    const options1 = createDecodeOptions();
    const parameters2 = {
      buffer: new Uint8Array(4),
    };

    const promise0 = DracoLoader.decodeBufferView(options0);
    const promise1 = DracoLoader.decodeBufferView(options1);
    const promise2 = DracoLoader.decodePointCloud(parameters2);

    await flush();
    expect(tasks.length).toBe(1);
    expect(tasks[0].args).toEqual([options0, [options0.array.buffer]]);

    tasks[0].resolve("result0");
    await expectAsync(promise0).toBeResolvedTo("result0");
    await flush();
    expect(tasks.length).toBe(2);
    expect(tasks[1].args).toEqual([options1, [options1.array.buffer]]);

    const error = new Error("decode failed");
    tasks[1].reject(error);
    await expectAsync(promise1).toBeRejectedWith(error);
    await flush();
    expect(tasks.length).toBe(3);
    expect(tasks[2].args).toEqual([parameters2, [parameters2.buffer.buffer]]);

    tasks[2].resolve("result2");
    await expectAsync(promise2).toBeResolvedTo("result2");
  });

  it("waits for the decoder to initialize", async function () {
    const initialization = createDeferred();
    spyOn(TaskProcessor.prototype, "initWebAssemblyModule").and.returnValue(
      initialization.promise,
    );
    const { scheduleTask, tasks } = spyOnScheduleTask();

    const options = createDecodeOptions();
    const promise = DracoLoader.decodeBufferView(options);

    await flush();
    expect(scheduleTask).not.toHaveBeenCalled();

    initialization.resolve(true);
    await flush();
    expect(scheduleTask).toHaveBeenCalledWith(options, [options.array.buffer]);

    tasks[0].resolve("result");
    await expectAsync(promise).toBeResolvedTo("result");
  });

  it("rejects decodes when the decoder fails to initialize", async function () {
    const initialization = createDeferred();
    spyOn(TaskProcessor.prototype, "initWebAssemblyModule").and.returnValue(
      initialization.promise,
    );
    const { scheduleTask } = spyOnScheduleTask();

    const queuedPromise = DracoLoader.decodeBufferView(createDecodeOptions());

    initialization.resolve(false);
    await expectAsync(queuedPromise).toBeRejectedWithError(
      RuntimeError,
      "Draco decoder could not be initialized.",
    );

    await expectAsync(
      DracoLoader.decodeBufferView(createDecodeOptions()),
    ).toBeRejectedWithError(
      RuntimeError,
      "Draco decoder could not be initialized.",
    );
    expect(scheduleTask).not.toHaveBeenCalled();
  });
});
